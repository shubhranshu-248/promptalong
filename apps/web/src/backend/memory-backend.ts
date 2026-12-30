import { MemoryHub, type Transport } from '@promptalong/core';
import type {
  ActionFailure,
  ActionResult,
  ContactInput,
  JoinResult,
  RoomBackend,
  RoomInfo,
  SessionInfo,
  SessionKind,
  SessionResult,
  SessionsResult,
  TouchResult,
} from './types';

export const ROOM_SIZE = 16;
/** people listed in one session (at most ROOM_SIZE of them are in the room at once) */
export const SESSION_SIZE = 64;
export const SESSIONS_PER_ROOM = 24;
/** the host may be away this long before the next person takes over (ADR-013) */
export const HOST_AWAY_MS = 60_000;
/** a room nobody used this long closes */
export const IDLE_MS = 5 * 24 * 3600 * 1000;

interface StoredSession {
  info: SessionInfo;
  snapshot: Uint8Array | null;
  saves: { by: string; bytes: number }[];
}

interface Seat {
  slot: number;
  removed: boolean;
  left: boolean;
  joinedAt: number;
  lastSeen: number;
}

interface StoredRoom {
  info: RoomInfo;
  seats: Map<string, Seat>;
  snapshot: Uint8Array | null;
  saves: { by: string; bytes: number }[];
  sessions: Map<string, StoredSession>;
}

/** One in-memory "server" shared by several people's backends (tests only). */
export class MemoryServer {
  readonly rooms = new Map<string, StoredRoom>();
  online = true;
  /** terms accepted ("uid:version"), contact messages and counted sends */
  readonly accepted = new Set<string>();
  readonly contact: ContactInput[] = [];
  sends = 0;
  /** the server's clock (tests move it forward) */
  now: () => number = () => Date.now();
  private next = 1;
  /** one in-page channel per session (the room's own channel is `hub`) */
  private readonly sessionHubs = new Map<string, MemoryHub>();

  constructor(readonly hub: MemoryHub) {}

  sessionHub(id: string): MemoryHub {
    let hub = this.sessionHubs.get(id);
    if (!hub) {
      hub = new MemoryHub();
      this.sessionHubs.set(id, hub);
    }
    return hub;
  }

  sessionById(id: string): { room: StoredRoom; session: StoredSession } | null {
    for (const room of this.rooms.values()) {
      const session = room.sessions.get(id);
      if (session) return { room, session };
    }
    return null;
  }

  backendFor(uid: string): MemoryBackend {
    return new MemoryBackend(this, uid);
  }

  byCode(code: string): StoredRoom | undefined {
    return [...this.rooms.values()].find((r) => r.info.code === code);
  }

  newId(): string {
    return `room-${String(this.next++)}`;
  }

  /** Closes a room nobody used for IDLE_MS; true when it is closed. */
  closeIfIdle(room: StoredRoom): boolean {
    const last = room.info.lastActiveAt ?? this.now();
    if (room.info.closedAt === null && this.now() - last > IDLE_MS) {
      room.info.closedAt = last + IDLE_MS;
      room.info.closedReason = 'idle';
      room.info.sessionsRev += 1;
    }
    return room.info.closedAt !== null;
  }

  /** Both default sessions exist and have this person; true when something changed. */
  ensureDefaults(room: StoredRoom, uid: string): boolean {
    let changed = false;
    const list = [...room.sessions.values()];
    const make = (kind: SessionKind, name: string): StoredSession => {
      const info: SessionInfo = {
        id: `${room.info.id}-${kind === 'chat' ? 'general' : 'room'}`,
        roomId: room.info.id,
        name,
        isDefault: true,
        kind,
        members: [],
        createdAt: new Date(this.now()).toISOString(),
      };
      const stored = { info, snapshot: null, saves: [] };
      room.sessions.set(info.id, stored);
      changed = true;
      return stored;
    };
    const chat =
      list.find((x) => x.info.isDefault && x.info.kind === 'chat') ?? make('chat', 'General');
    const own =
      list.find((x) => x.info.isDefault && x.info.kind === 'prompt') ??
      make('prompt', room.info.name.trim().slice(0, 40) || 'Untitled room');
    for (const x of [chat, own]) {
      if (!x.info.members.includes(uid)) {
        x.info.members = [...x.info.members, uid];
        changed = true;
      }
    }
    return changed;
  }
}

/** The room rules of the database, in memory, for unit tests of the app's side. */
export class MemoryBackend implements RoomBackend {
  readonly server = true;
  touches = 0;

  constructor(
    private readonly world: MemoryServer,
    private readonly me: string,
  ) {}

  uid(): Promise<string | null> {
    return Promise.resolve(this.world.online ? this.me : null);
  }

  createRoom(input: { code: string; name: string }): Promise<JoinResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const existing = this.world.byCode(input.code);
    if (existing) {
      return Promise.resolve(
        existing.info.hostUid === this.me
          ? { ok: true, room: { ...existing.info }, uid: this.me, slot: 1 }
          : { ok: false, reason: 'code-taken' },
      );
    }
    const now = this.world.now();
    const info: RoomInfo = {
      id: this.world.newId(),
      code: input.code,
      name: input.name,
      hostUid: this.me,
      locked: false,
      sessionsRev: 0,
      lastActiveAt: now,
      closedAt: null,
      closedReason: null,
      autoHostFrom: null,
    };
    const room: StoredRoom = {
      info,
      seats: new Map([
        [this.me, { slot: 1, removed: false, left: false, joinedAt: now, lastSeen: now }],
      ]),
      snapshot: null,
      saves: [],
      sessions: new Map(),
    };
    this.world.rooms.set(info.id, room);
    this.world.ensureDefaults(room, this.me);
    return Promise.resolve({ ok: true, room: { ...info }, uid: this.me, slot: 1 });
  }

  joinRoom(code: string): Promise<JoinResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.byCode(code);
    if (!room) return Promise.resolve({ ok: false, reason: 'not-found' });
    this.world.closeIfIdle(room);
    const seat = room.seats.get(this.me);
    if (seat?.removed)
      return Promise.resolve({ ok: false, reason: 'removed', name: room.info.name });
    if (!seat && room.info.closedAt !== null) {
      return Promise.resolve({ ok: false, reason: 'ended', name: room.info.name });
    }
    if (!seat && room.info.locked) {
      return Promise.resolve({ ok: false, reason: 'locked', name: room.info.name });
    }
    if (!seat && room.seats.size >= ROOM_SIZE) {
      return Promise.resolve({ ok: false, reason: 'full', name: room.info.name });
    }
    const now = this.world.now();
    const slot = seat?.slot ?? room.seats.size + 1;
    room.seats.set(this.me, {
      slot,
      removed: false,
      left: false,
      joinedAt: seat?.joinedAt ?? now,
      lastSeen: now,
    });
    if (this.world.ensureDefaults(room, this.me)) room.info.sessionsRev += 1;
    this.giveHostBack(room);
    // the answer says when the room was last used before this visit
    const answer = { ...room.info };
    if (room.info.closedAt === null) room.info.lastActiveAt = now;
    return Promise.resolve({ ok: true, room: answer, uid: this.me, slot });
  }

  touch(roomId: string): Promise<TouchResult> {
    this.touches += 1;
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.rooms.get(roomId);
    const seat = room?.seats.get(this.me);
    if (!room || !seat) return Promise.resolve({ ok: false, reason: 'not-member' });
    if (seat.removed) return Promise.resolve({ ok: false, reason: 'removed' });
    const now = this.world.now();
    seat.lastSeen = now;
    seat.left = false;
    if (!this.world.closeIfIdle(room)) {
      this.giveHostBack(room);
      const host = room.seats.get(room.info.hostUid);
      const hostHere = host && !host.removed && now - host.lastSeen < HOST_AWAY_MS;
      if (room.info.hostUid !== this.me && !hostHere) {
        const next = [...room.seats.entries()]
          .filter(
            ([uid, s]) =>
              uid !== room.info.hostUid && !s.removed && !s.left && now - s.lastSeen < HOST_AWAY_MS,
          )
          .sort(([ua, a], [ub, b]) => a.joinedAt - b.joinedAt || (ua < ub ? -1 : 1))[0];
        if (next?.[0] === this.me) {
          room.info.autoHostFrom ??= room.info.hostUid;
          room.info.hostUid = this.me;
          room.info.sessionsRev += 1;
        }
      }
      room.info.lastActiveAt = now;
    }
    return Promise.resolve({ ok: true, room: { ...room.info } });
  }

  private giveHostBack(room: StoredRoom): void {
    if (room.info.autoHostFrom !== this.me || room.info.hostUid === this.me) return;
    room.info.hostUid = this.me;
    room.info.autoHostFrom = null;
    room.info.sessionsRev += 1;
  }

  leave(roomId: string, state?: Uint8Array): void {
    // seats are kept: a person who left may come back
    if (state) void this.saveSnapshot(roomId, state);
    const seat = this.world.rooms.get(roomId)?.seats.get(this.me);
    if (seat && !seat.removed) seat.left = true;
  }

  setLocked(roomId: string, locked: boolean): Promise<ActionResult> {
    return this.asHost(roomId, (room) => {
      if (this.world.closeIfIdle(room)) return 'closed';
      room.info.locked = locked;
      return null;
    });
  }

  removeMember(roomId: string, uid: string): Promise<ActionResult> {
    return this.asHost(roomId, (room) => {
      const seat = room.seats.get(uid);
      if (seat) seat.removed = true;
      for (const s of room.sessions.values()) {
        s.info.members = s.info.members.filter((m) => m !== uid);
      }
      room.info.sessionsRev += 1;
      return null;
    });
  }

  transferHost(roomId: string, uid: string): Promise<ActionResult> {
    return this.asHost(roomId, (room) => {
      const seat = room.seats.get(uid);
      if (uid === this.me || !seat || seat.removed || seat.left) return 'not-member';
      room.info.hostUid = uid;
      room.info.autoHostFrom = null;
      room.info.sessionsRev += 1;
      return null;
    });
  }

  acceptTerms(version: string): Promise<ActionResult> {
    this.world.accepted.add(`${this.me}:${version}`);
    return Promise.resolve({ ok: true });
  }

  submitContact(input: ContactInput): Promise<ActionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    this.world.contact.push({ ...input });
    return Promise.resolve({ ok: true });
  }

  noteSend(): void {
    this.world.sends += 1;
  }

  noteAnswer(): void {
    // the numbers are the database's business
  }

  noteCall(): Promise<ActionResult> {
    return Promise.resolve(this.world.online ? { ok: true } : { ok: false, reason: 'offline' });
  }

  reportRoom(): Promise<ActionResult> {
    return Promise.resolve(this.world.online ? { ok: true } : { ok: false, reason: 'offline' });
  }

  reportError(): void {
    // nothing to do
  }

  endRoom(roomId: string): Promise<ActionResult> {
    return this.asHost(roomId, (room) => {
      if (room.info.closedAt === null) {
        room.info.closedAt = this.world.now();
        room.info.closedReason = 'ended';
        room.info.sessionsRev += 1;
      }
      return null;
    });
  }

  deleteRoom(roomId: string): Promise<ActionResult> {
    return this.asHost(roomId, () => {
      this.world.rooms.delete(roomId);
      return null;
    });
  }

  loadSnapshot(roomId: string): Promise<Uint8Array | null> {
    const room = this.world.rooms.get(roomId);
    return Promise.resolve(room?.seats.has(this.me) ? room.snapshot : null);
  }

  saveSnapshot(roomId: string, state: Uint8Array): Promise<ActionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.rooms.get(roomId);
    const seat = room?.seats.get(this.me);
    if (!room || !seat || seat.removed) return Promise.resolve({ ok: false, reason: 'not-member' });
    if (this.world.closeIfIdle(room)) return Promise.resolve({ ok: false, reason: 'closed' });
    room.snapshot = state;
    room.saves.push({ by: this.me, bytes: state.length });
    return Promise.resolve({ ok: true });
  }

  transport(): Transport {
    return this.world.hub.createTransport();
  }

  // --- sessions -------------------------------------------------------------------------------

  private canSee(room: StoredRoom, session: StoredSession): boolean {
    const seat = room.seats.get(this.me);
    if (!seat || seat.removed) return false;
    return room.info.hostUid === this.me || session.info.members.includes(this.me);
  }

  private validMembers(room: StoredRoom, members: string[]): boolean {
    const unique = new Set(members);
    if (unique.size !== members.length || unique.size < 1 || unique.size > SESSION_SIZE) {
      return false;
    }
    return members.every((m) => {
      const seat = room.seats.get(m);
      return seat !== undefined && !seat.removed;
    });
  }

  listSessions(roomId: string): Promise<SessionsResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.rooms.get(roomId);
    const seat = room?.seats.get(this.me);
    if (!room || !seat) return Promise.resolve({ ok: false, reason: 'not-member' });
    if (seat.removed) return Promise.resolve({ ok: false, reason: 'removed' });
    const sessions = [...room.sessions.values()]
      .filter((s) => this.canSee(room, s))
      .map((s) => ({ ...s.info, members: [...s.info.members] }));
    return Promise.resolve({ ok: true, rev: room.info.sessionsRev, sessions });
  }

  createSession(roomId: string, name: string, members: string[]): Promise<SessionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.rooms.get(roomId);
    if (room?.info.hostUid !== this.me) return Promise.resolve({ ok: false, reason: 'not-host' });
    if (this.world.closeIfIdle(room)) return Promise.resolve({ ok: false, reason: 'closed' });
    if ([...room.sessions.values()].filter((s) => !s.info.isDefault).length >= SESSIONS_PER_ROOM) {
      return Promise.resolve({ ok: false, reason: 'too-many' });
    }
    const clean = name.trim().slice(0, 40);
    if (!clean || !this.validMembers(room, members)) {
      return Promise.resolve({ ok: false, reason: 'invalid' });
    }
    const info: SessionInfo = {
      id: `${roomId}-${this.world.newId()}`,
      roomId,
      name: clean,
      isDefault: false,
      kind: 'prompt',
      members: [...members],
      createdAt: new Date().toISOString(),
    };
    room.sessions.set(info.id, { info, snapshot: null, saves: [] });
    room.info.sessionsRev += 1;
    return Promise.resolve({ ok: true, session: { ...info, members: [...members] } });
  }

  updateSession(
    sessionId: string,
    patch: { name?: string; members?: string[] },
  ): Promise<SessionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const found = this.world.sessionById(sessionId);
    if (found?.room.info.hostUid !== this.me) {
      return Promise.resolve({ ok: false, reason: 'not-host' });
    }
    const { room, session } = found;
    if (this.world.closeIfIdle(room)) return Promise.resolve({ ok: false, reason: 'closed' });
    const fixedName = session.info.isDefault && session.info.kind === 'chat';
    if ((patch.name !== undefined && fixedName) || (patch.members && session.info.isDefault)) {
      return Promise.resolve({ ok: false, reason: 'invalid' });
    }
    const name = patch.name === undefined ? session.info.name : patch.name.trim().slice(0, 40);
    if (!name || (patch.members && !this.validMembers(room, patch.members))) {
      return Promise.resolve({ ok: false, reason: 'invalid' });
    }
    session.info.name = name;
    if (patch.members) session.info.members = [...patch.members];
    room.info.sessionsRev += 1;
    return Promise.resolve({
      ok: true,
      session: { ...session.info, members: [...session.info.members] },
    });
  }

  loadSessionSnapshot(sessionId: string): Promise<Uint8Array | null> {
    const found = this.world.sessionById(sessionId);
    return Promise.resolve(
      found && this.canSee(found.room, found.session) ? found.session.snapshot : null,
    );
  }

  saveSessionSnapshot(sessionId: string, state: Uint8Array): Promise<ActionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const found = this.world.sessionById(sessionId);
    if (!found || !this.canSee(found.room, found.session)) {
      return Promise.resolve({ ok: false, reason: 'not-member' });
    }
    if (this.world.closeIfIdle(found.room)) return Promise.resolve({ ok: false, reason: 'closed' });
    found.session.snapshot = state;
    found.session.saves.push({ by: this.me, bytes: state.length });
    return Promise.resolve({ ok: true });
  }

  saveSessionOnLeave(sessionId: string, state: Uint8Array): void {
    void this.saveSessionSnapshot(sessionId, state);
  }

  sessionTransport(_room: RoomInfo, sessionId: string): Transport {
    return this.world.sessionHub(sessionId).createTransport();
  }

  private asHost(
    roomId: string,
    change: (room: StoredRoom) => ActionFailure | null,
  ): Promise<ActionResult> {
    if (!this.world.online) return Promise.resolve({ ok: false, reason: 'offline' });
    const room = this.world.rooms.get(roomId);
    if (room?.info.hostUid !== this.me) return Promise.resolve({ ok: false, reason: 'not-host' });
    const failure = change(room);
    return Promise.resolve(failure ? { ok: false, reason: failure } : { ok: true });
  }
}
