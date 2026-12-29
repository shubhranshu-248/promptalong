#!/usr/bin/env node
// Local relay for development and end-to-end tests. Not for production.
//
// It stands in for the hosted backend with the same rules, kept in memory:
//   * a broadcast channel per room (WebSocket): a text message from one socket goes to every other
//     socket in the same room; only people with a seat in the room may connect
//   * the room functions of supabase/migrations (POST /api/{name}, JSON in, JSON out):
//     create_room, join_room, touch_room, leave_room, set_room_locked, remove_member,
//     transfer_host, delete_room, save_snapshot, load_snapshot, and the sessions of
//     supabase/migrations/20261127090000_sessions.sql: list_sessions, create_session,
//     update_session, delete_session, save_session_snapshot, load_session_snapshot
//   * the General chat and host rules of 20261202090000_general_chat_and_host_rules.sql: two
//     default sessions (General chat + the room's own session), no deletes, end_room, rooms
//     closing after RELAY_IDLE_MS without use, host passing on after RELAY_HOST_AWAY_MS
//   * the site functions of 20261203090000_legal_contact_stats.sql: list_legal_pages (from
//     apps/web/content/legal), accept_terms, submit_contact, note_send, public_stats
//   * from 20261229090000_admin.sql: public_config (standard settings), report_room, note_answer,
//     note_call, report_error. The admin functions are not here (tests answer them themselves)
//   * a channel per session (`?room=session:{id}`): members and the host only; nothing is
//     passed on in a closed room
// The caller's browser id (`uid` in the body) stands in for a signed-in user. Everything is
// forgotten when the relay stops.
//
//   node scripts/dev-relay.mjs            (port 8787, or RELAY_PORT)
//   RELAY_RATE_LIMITS=1                   also enforce 5 rooms / 30 join attempts per hour
//   RELAY_HOST_AWAY_MS / RELAY_IDLE_MS    shorter host-away and idle times (tests)
//   RELAY_TEST=1                          POST /api/test_age_room moves a room's last use back
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.RELAY_PORT ?? 8787);
const RATE_LIMITS = process.env.RELAY_RATE_LIMITS === '1';
const MAX_PAYLOAD = 512 * 1024;
const MAX_BODY = 12 * 1024 * 1024;
const MAX_SNAPSHOT = 8 * 1024 * 1024;
const ACTIVE_MS = 90_000;
const HOST_AWAY_MS = Number(process.env.RELAY_HOST_AWAY_MS ?? 60_000);
const IDLE_MS = Number(process.env.RELAY_IDLE_MS ?? 5 * 24 * 3600 * 1000);
const KEEP_CLOSED_MS = 30 * 24 * 3600 * 1000;
const TEST = process.env.RELAY_TEST === '1';
const CODE_RE = /^[1-9A-HJKMNP-TV-Z]{6}$/u;
const UID_RE = /^[A-Za-z0-9-]{8,64}$/u;

/**
 * @typedef {{ uid: string, slot: number, displayName: string, lastSeen: number, left: boolean, removed: boolean, joinedAt: number }} Member
 * @typedef {{ id: string, roomId: string, name: string, isDefault: boolean, kind: 'chat' | 'prompt', createdAt: string, members: string[], snapshot: string | null }} Session
 * @typedef {{ id: string, code: string, name: string, hostUid: string, locked: boolean, members: Map<string, Member>, snapshot: string | null, sessionsRev: number, lastActive: number, closedAt: number | null, closedReason: 'ended' | 'idle' | null, autoHostFrom: string | null }} Room
 */
const ROOM_SIZE = 16;
const SESSION_SIZE = 64;
const SESSIONS_PER_ROOM = 24;
/** @type {Map<string, Session>} session id -> session */
const sessions = new Map();
/** @type {Map<string, Room>} room id -> room */
const rooms = new Map();
/** @type {Map<string, string>} code -> room id */
const codes = new Map();
/** @type {Map<string, Set<import('ws').WebSocket & { uid?: string }>>} room id -> sockets */
const sockets = new Map();
/** @type {Map<string, number[]>} "uid:kind" -> times */
const hits = new Map();
let messages = 0;

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

const LEGAL = [
  ['acceptable-use', 'Acceptable Use Policy'],
  ['privacy', 'Privacy Policy'],
  ['terms', 'Terms of Service'],
];
const STARTED = new Date().toISOString();
/** @type {{ kind: string, name: string, email: string, message: string }[]} */
const contactMessages = [];
const accepted = new Set();
/** day (YYYY-MM-DD) -> sends */
const sendsByDay = new Map();
/** room id -> created (ms) */
const createdAt = new Map();
/** functions anyone may call, without an anonymous user */
const PUBLIC = new Set(['list_legal_pages', 'public_stats', 'public_config']);
const roomJson = (r) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  host_uid: r.hostUid,
  locked: r.locked,
  sessions_rev: r.sessionsRev,
  last_active_at: new Date(r.lastActive).toISOString(),
  closed_at: r.closedAt === null ? null : new Date(r.closedAt).toISOString(),
  closed_reason: r.closedReason,
  auto_host_from: r.autoHostFrom,
});
const sessionJson = (x) => ({
  id: x.id,
  room_id: x.roomId,
  name: x.name,
  is_default: x.isDefault,
  kind: x.kind,
  created_at: x.createdAt,
  members: [...x.members],
});
const roomSessions = (roomId) => [...sessions.values()].filter((x) => x.roomId === roomId);
/** a seat in the room, and a member of the session or the room's host */
function canUseSession(uid, x) {
  const room = rooms.get(x?.roomId ?? '');
  const member = room?.members.get(uid);
  if (!room || !member || !seated(member)) return false;
  return room.hostUid === uid || x.members.includes(uid);
}
function validMembers(room, members) {
  if (!Array.isArray(members) || members.length < 1 || members.length > SESSION_SIZE) return false;
  if (new Set(members).size !== members.length) return false;
  return members.every((m) => {
    const seat = room.members.get(m);
    return seat && !seat.removed;
  });
}
function newSession(room, name, members, isDefault, kind = 'prompt') {
  /** @type {Session} */
  const x = {
    id: randomUUID(),
    roomId: room.id,
    name,
    isDefault,
    kind,
    createdAt: new Date(Date.now() + (kind === 'prompt' && isDefault ? 1 : 0)).toISOString(),
    members: [...members],
    snapshot: null,
  };
  sessions.set(x.id, x);
  room.sessionsRev += 1;
  return x;
}
const cleanLine = (text, max) =>
  String(text ?? '')
    // eslint-disable-next-line no-control-regex -- control characters are what is being removed
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max)
    .trim();
const seated = (m) => !m.removed && !m.left;

/** Closes a room nobody used for IDLE_MS; true when it is closed. */
function closeIfIdle(room) {
  if (room.closedAt === null && Date.now() - room.lastActive > IDLE_MS) {
    room.closedAt = room.lastActive + IDLE_MS;
    room.closedReason = 'idle';
    room.sessionsRev += 1;
  }
  return room.closedAt !== null;
}
const used = (room) => {
  if (room.closedAt === null) room.lastActive = Date.now();
};
/** both default sessions exist and have this person; true when something changed */
function ensureDefaults(room, uid) {
  let changed = false;
  const list = roomSessions(room.id);
  let chat = list.find((x) => x.isDefault && x.kind === 'chat');
  let own = list.find((x) => x.isDefault && x.kind === 'prompt');
  if (!chat) {
    chat = newSession(room, 'General', [], true, 'chat');
    changed = true;
  }
  if (!own) {
    own = newSession(room, cleanLine(room.name, 40) || 'Untitled room', [], true, 'prompt');
    changed = true;
  }
  for (const x of [chat, own]) {
    if (!x.members.includes(uid)) {
      x.members.push(uid);
      changed = true;
    }
  }
  return changed;
}
function giveHostBack(room, uid) {
  if (room.autoHostFrom !== uid || room.hostUid === uid) return;
  room.hostUid = uid;
  room.autoHostFrom = null;
  room.sessionsRev += 1;
}
const active = (m, now) => seated(m) && now - m.lastSeen < ACTIVE_MS;

function rateLimited(uid, kind, max, always = false) {
  if (!RATE_LIMITS && !always) return false;
  const key = `${uid}:${kind}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

function kick(roomId, uid) {
  for (const socket of sockets.get(roomId) ?? []) {
    if (uid === null || socket.uid === uid) socket.close(1008, 'no seat');
  }
}

const api = {
  create_room({ uid, code, name, displayName }) {
    const display = cleanLine(displayName, 24);
    if (typeof code !== 'string' || !CODE_RE.test(code) || !display) return fail('invalid');
    const existing = rooms.get(codes.get(code) ?? '');
    if (existing) {
      // asking twice for the same new room (a double click, a re-run effect) is not an error
      if (existing.hostUid !== uid) return fail('code_taken');
      return { ok: true, room: roomJson(existing), slot: 1, uid };
    }
    if (rateLimited(uid, 'create', 5)) return fail('rate_limited');
    /** @type {Room} */
    const room = {
      id: randomUUID(),
      code,
      name: cleanLine(name, 60) || 'Untitled room',
      hostUid: uid,
      locked: false,
      members: new Map(),
      snapshot: null,
      sessionsRev: 0,
      lastActive: Date.now(),
      closedAt: null,
      closedReason: null,
      autoHostFrom: null,
    };
    room.members.set(uid, {
      uid,
      slot: 1,
      displayName: display,
      lastSeen: Date.now(),
      left: false,
      removed: false,
      joinedAt: Date.now(),
    });
    rooms.set(room.id, room);
    codes.set(code, room.id);
    createdAt.set(room.id, Date.now());
    ensureDefaults(room, uid);
    return { ok: true, room: roomJson(room), slot: 1, uid };
  },

  join_room({ uid, code, displayName }) {
    const display = cleanLine(displayName, 24);
    if (typeof code !== 'string' || !CODE_RE.test(code) || !display) return fail('invalid');
    const room = rooms.get(codes.get(code) ?? '');
    if (!room) return rateLimited(uid, 'join', 30) ? fail('rate_limited') : fail('not_found');
    closeIfIdle(room);
    const member = room.members.get(uid);
    if (member?.removed) return fail('removed', { name: room.name });
    const now = Date.now();
    const others = [...room.members.values()].filter((m) => m.uid !== uid && active(m, now));
    if (!member) {
      if (rateLimited(uid, 'join', 30)) return fail('rate_limited');
      if (room.closedAt !== null) return fail('ended', { name: room.name });
      if (room.locked) return fail('locked', { name: room.name });
    }
    if (others.length >= ROOM_SIZE) return fail('full', { name: room.name });
    const taken = new Set(others.map((m) => m.slot));
    let slot = member && !taken.has(member.slot) ? member.slot : 0;
    for (let s = 1; s <= ROOM_SIZE && slot === 0; s++) if (!taken.has(s)) slot = s;
    room.members.set(uid, {
      uid,
      slot,
      displayName: display,
      lastSeen: now,
      left: false,
      removed: false,
      joinedAt: member?.joinedAt ?? now,
    });
    if (ensureDefaults(room, uid)) room.sessionsRev += 1;
    giveHostBack(room, uid);
    // the answer says when the room was last used before this visit
    const answer = roomJson(room);
    used(room);
    return { ok: true, room: answer, slot, uid };
  },

  touch_room({ uid, room: id }) {
    const room = rooms.get(id);
    const member = room?.members.get(uid);
    if (!room || !member) return fail('not_member');
    if (member.removed) return fail('removed');
    const now = Date.now();
    member.lastSeen = now;
    member.left = false;
    if (!closeIfIdle(room)) {
      giveHostBack(room, uid);
      const host = room.members.get(room.hostUid);
      const hostHere = host && !host.removed && now - host.lastSeen < HOST_AWAY_MS;
      if (room.hostUid !== uid && !hostHere) {
        const next = [...room.members.values()]
          .filter((m) => m.uid !== room.hostUid && seated(m) && now - m.lastSeen < HOST_AWAY_MS)
          .sort((a, b) => a.joinedAt - b.joinedAt || (a.uid < b.uid ? -1 : 1))[0];
        if (next?.uid === uid) {
          room.autoHostFrom ??= room.hostUid;
          room.hostUid = uid;
          room.sessionsRev += 1;
        }
      }
      used(room);
    }
    return { ok: true, room: roomJson(room) };
  },

  leave_room({ uid, room: id, state }) {
    // a closing page sends its last copy of the room with it (a refused copy still leaves)
    if (state !== undefined && state !== null) api.save_snapshot({ uid, room: id, state });
    const member = rooms.get(id)?.members.get(uid);
    if (member && !member.removed) member.left = true;
    return { ok: true };
  },

  set_room_locked({ uid, room: id, locked }) {
    const room = rooms.get(id);
    if (room?.hostUid !== uid) return fail('not_host');
    if (closeIfIdle(room)) return fail('closed');
    room.locked = locked === true;
    return { ok: true, locked: room.locked };
  },

  remove_member({ uid, room: id, target }) {
    const room = rooms.get(id);
    if (room?.hostUid !== uid) return fail('not_host');
    if (target === uid) return fail('invalid');
    const member = room.members.get(target);
    if (!member || member.removed) return fail('not_member');
    member.removed = true;
    kick(id, target);
    for (const x of roomSessions(id)) kick(`session:${x.id}`, target);
    return { ok: true };
  },

  transfer_host({ uid, room: id, target }) {
    const room = rooms.get(id);
    if (room?.hostUid !== uid) return fail('not_host');
    const member = room.members.get(target);
    if (target === uid || !member || !seated(member)) return fail('not_member');
    room.hostUid = target;
    room.autoHostFrom = null;
    room.sessionsRev += 1;
    return { ok: true, host_uid: target };
  },

  end_room({ uid, room: id }) {
    const room = rooms.get(id);
    const me = room?.members.get(uid);
    if (!room || room.hostUid !== uid || !me || !seated(me)) return fail('not_host');
    if (room.closedAt === null) {
      room.closedAt = Date.now();
      room.closedReason = 'ended';
      room.sessionsRev += 1;
    }
    return { ok: true, room: roomJson(room) };
  },

  list_legal_pages() {
    return LEGAL.map(([slug, title]) => ({
      slug,
      title,
      body: readFileSync(new URL(`../apps/web/content/legal/${slug}.md`, import.meta.url), 'utf8'),
      version: 1,
      updated_at: STARTED,
    }));
  },

  accept_terms({ uid, version }) {
    if (typeof version !== 'string' || !/^[0-9A-Za-z.-]{1,32}$/u.test(version)) {
      return fail('invalid');
    }
    accepted.add(`${uid}:${version}`);
    return { ok: true };
  },

  submit_contact({ uid, kind, name, email, message }) {
    const clean = cleanLine(name, 80);
    const mail = String(email ?? '')
      .trim()
      .toLowerCase();
    const text = String(message ?? '').trim();
    if (
      !['contact', 'grievance', 'deletion'].includes(kind) ||
      !clean ||
      mail.length > 254 ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(mail) ||
      text.length < 10 ||
      text.length > 4000
    ) {
      return fail('invalid');
    }
    if (rateLimited(uid, 'contact', 5, true)) return fail('rate_limited');
    contactMessages.push({ kind, name: clean, email: mail, message: text });
    return { ok: true };
  },

  note_send({ uid, room: id }) {
    const room = rooms.get(id);
    const me = room?.members.get(uid);
    if (!room || !me || !seated(me)) return fail('not_member');
    if (closeIfIdle(room)) return fail('closed');
    const day = new Date().toISOString().slice(0, 10);
    sendsByDay.set(day, (sendsByDay.get(day) ?? 0) + 1);
    return { ok: true };
  },

  note_answer({ uid, room: id }) {
    const me = rooms.get(id)?.members.get(uid);
    return me && seated(me) ? { ok: true } : fail('not_member');
  },

  note_call({ uid, room: id }) {
    const me = rooms.get(id)?.members.get(uid);
    return me && seated(me) ? { ok: true } : fail('not_member');
  },

  report_room({ uid, room: id, category, message, person }) {
    const room = rooms.get(id);
    if (!room?.members.has(uid)) return fail('not_member');
    if (
      !['abuse', 'sexual', 'illegal', 'spam', 'privacy', 'other'].includes(category) ||
      String(message ?? '').length > 1000 ||
      (person && !room.members.has(person))
    ) {
      return fail('invalid');
    }
    return rateLimited(uid, 'report', 5, true) ? fail('rate_limited') : { ok: true };
  },

  report_error() {
    return { ok: true };
  },

  // the settings the admin panel changes in the database: here always the standard ones
  public_config() {
    return {
      maintenance: false,
      maintenance_message: '',
      allow_create: true,
      allow_join: true,
      allow_voice: true,
      banner: { on: false, text: '', tone: 'info' },
      room_idle_days: 5,
      keep_closed_days: 30,
      prompt_ideas: [],
      credit_line: '',
      about: '',
    };
  },

  public_stats() {
    const now = Date.now();
    let roomsOpen = 0;
    let people = 0;
    for (const room of rooms.values()) {
      if (room.closedAt !== null) continue;
      const here = [...room.members.values()].filter((m) => active(m, now)).length;
      if (here > 0) roomsOpen += 1;
      people += here;
    }
    const week = now - 7 * 24 * 3600 * 1000;
    let prompts = 0;
    for (const [day, n] of sendsByDay) if (Date.parse(day) > week - 24 * 3600 * 1000) prompts += n;
    return {
      rooms_open_now: roomsOpen,
      people_now: people,
      rooms_this_week: [...createdAt.values()].filter((t) => t > week).length,
      prompts_this_week: prompts,
    };
  },

  /** tests only (RELAY_TEST=1): the room (id or code) was last used `ms` ago */
  test_age_room({ room: id, code, ms }) {
    const room = rooms.get(id ?? codes.get(code) ?? '');
    if (!TEST || !room) return fail('invalid');
    room.lastActive = Date.now() - Number(ms);
    return { ok: true };
  },

  delete_room({ uid, room: id }) {
    const room = rooms.get(id);
    if (room?.hostUid !== uid) return fail('not_host');
    rooms.delete(id);
    codes.delete(room.code);
    kick(id, null);
    for (const x of roomSessions(id)) {
      kick(`session:${x.id}`, null);
      sessions.delete(x.id);
    }
    return { ok: true };
  },

  list_sessions({ uid, room: id }) {
    const room = rooms.get(id);
    const member = room?.members.get(uid);
    if (!room || !member || !seated(member)) return fail('not_member');
    const list = roomSessions(id)
      .filter((x) => canUseSession(uid, x))
      .sort(
        (a, b) =>
          Number(b.isDefault) - Number(a.isDefault) ||
          Number(b.kind === 'chat') - Number(a.kind === 'chat') ||
          a.createdAt.localeCompare(b.createdAt),
      );
    return { ok: true, rev: room.sessionsRev, sessions: list.map(sessionJson) };
  },

  create_session({ uid, room: id, name, members }) {
    const room = rooms.get(id);
    const me = room?.members.get(uid);
    if (!room || room.hostUid !== uid || !me || !seated(me)) return fail('not_host');
    if (closeIfIdle(room)) return fail('closed');
    const clean = cleanLine(name, 40);
    if (!clean || !validMembers(room, members)) return fail('invalid');
    if (roomSessions(id).filter((x) => !x.isDefault).length >= SESSIONS_PER_ROOM) {
      return fail('too_many');
    }
    used(room);
    return { ok: true, session: sessionJson(newSession(room, clean, members, false)) };
  },

  update_session({ uid, session: sid, name, members }) {
    const x = sessions.get(sid);
    const room = rooms.get(x?.roomId ?? '');
    if (!x || !room || room.hostUid !== uid) return fail('not_host');
    if (closeIfIdle(room)) return fail('closed');
    const renaming = name !== null && name !== undefined;
    const moving = members !== null && members !== undefined;
    // General keeps its name; the two default sessions always have everyone
    if ((renaming && x.isDefault && x.kind === 'chat') || (moving && x.isDefault)) {
      return fail('invalid');
    }
    if (name !== null && name !== undefined) {
      const clean = cleanLine(name, 40);
      if (!clean) return fail('invalid');
      x.name = clean;
    }
    if (members !== null && members !== undefined) {
      if (!validMembers(room, members)) return fail('invalid');
      const gone = x.members.filter((m) => !members.includes(m));
      // keep the people already in it first, in their order, then the new ones
      x.members = [
        ...x.members.filter((m) => members.includes(m)),
        ...members.filter((m) => !x.members.includes(m)),
      ];
      for (const m of gone) if (m !== room.hostUid) kick(`session:${x.id}`, m);
    }
    room.sessionsRev += 1;
    return { ok: true, session: sessionJson(x) };
  },

  // sessions are never deleted (ADR-013)
  delete_session({ uid, session: sid }) {
    const x = sessions.get(sid);
    const room = rooms.get(x?.roomId ?? '');
    if (!x || !room || room.hostUid !== uid) return fail('not_host');
    return fail('invalid');
  },

  save_session_snapshot({ uid, session: sid, state }) {
    const x = sessions.get(sid);
    if (!x || !canUseSession(uid, x)) return fail('not_member');
    const room = rooms.get(x.roomId);
    if (!room || closeIfIdle(room)) return fail('closed');
    if (typeof state !== 'string' || state.length === 0 || !/^[A-Za-z0-9+/]+=*$/u.test(state)) {
      return fail('invalid');
    }
    if (Math.floor((state.length * 3) / 4) > MAX_SNAPSHOT) return fail('too_large');
    x.snapshot = state;
    used(room);
    return { ok: true };
  },

  load_session_snapshot({ uid, session: sid }) {
    const x = sessions.get(sid);
    if (!x || !canUseSession(uid, x)) return fail('not_member');
    return { ok: true, state: x.snapshot };
  },

  save_snapshot({ uid, room: id, state }) {
    const room = rooms.get(id);
    const member = room?.members.get(uid);
    if (!room || !member || !seated(member)) return fail('not_member');
    if (closeIfIdle(room)) return fail('closed');
    if (typeof state !== 'string' || state.length === 0 || !/^[A-Za-z0-9+/]+=*$/u.test(state)) {
      return fail('invalid');
    }
    if (Math.floor((state.length * 3) / 4) > MAX_SNAPSHOT) return fail('too_large');
    room.snapshot = state;
    used(room);
    return { ok: true };
  },

  load_snapshot({ uid, room: id }) {
    const room = rooms.get(id);
    const member = room?.members.get(uid);
    if (!room || !member || !seated(member)) return fail('not_member');
    return { ok: true, state: room.snapshot };
  },
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
};

const server = createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json', ...CORS });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const name = /^\/api\/([a-z_]+)$/u.exec(url.pathname)?.[1];
  if (req.method !== 'POST' || !name || !Object.hasOwn(api, name)) {
    send(200, { ok: true, rooms: rooms.size, messages });
    return;
  }
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) req.destroy();
    else chunks.push(chunk);
  });
  req.on('end', () => {
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      send(400, fail('invalid'));
      return;
    }
    if (typeof body !== 'object' || body === null) {
      send(400, fail('invalid'));
      return;
    }
    if (!PUBLIC.has(name) && !UID_RE.test(String(body.uid))) {
      send(200, fail('not_signed_in'));
      return;
    }
    send(200, api[name](body));
  });
});

const wss = new WebSocketServer({ server, maxPayload: MAX_PAYLOAD });

wss.on('connection', (socket, req) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const roomId = url.searchParams.get('room') ?? '';
  const uid = url.searchParams.get('uid') ?? '';
  // like a private channel: only people with a seat in the room get in; a session's channel
  // only its members and the room's host
  const allowed = roomId.startsWith('session:')
    ? canUseSession(uid, sessions.get(roomId.slice('session:'.length)))
    : (() => {
        const member = rooms.get(roomId)?.members.get(uid);
        return Boolean(member && seated(member));
      })();
  if (!allowed) {
    socket.close(1008, 'no seat');
    return;
  }
  socket.uid = uid;
  let members = sockets.get(roomId);
  if (!members) {
    members = new Set();
    sockets.set(roomId, members);
  }
  members.add(socket);

  const homeRoom = roomId.startsWith('session:')
    ? rooms.get(sessions.get(roomId.slice('session:'.length))?.roomId ?? '')
    : rooms.get(roomId);

  socket.on('message', (data, isBinary) => {
    if (isBinary) return;
    // a closed room is read-only: nothing is passed on
    if (!homeRoom || homeRoom.closedAt !== null) return;
    messages += 1;
    const text = data.toString();
    for (const peer of members) {
      if (peer !== socket && peer.readyState === peer.OPEN) peer.send(text);
    }
  });

  socket.on('close', () => {
    members.delete(socket);
    if (members.size === 0) sockets.delete(roomId);
  });
});

// rooms closed 30 days ago are forgotten (like the daily clean-up of the database)
setInterval(() => {
  for (const room of rooms.values()) {
    closeIfIdle(room);
    if (room.closedAt !== null && Date.now() - room.closedAt > KEEP_CLOSED_MS) {
      rooms.delete(room.id);
      codes.delete(room.code);
      for (const x of roomSessions(room.id)) sessions.delete(x.id);
    }
  }
}, 3_600_000).unref();

server.listen(PORT, () => {
  console.log(`relay listening on ws://localhost:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    wss.close();
    server.close(() => process.exit(0));
  });
}
