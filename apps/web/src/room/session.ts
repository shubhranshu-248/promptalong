import {
  RoomSync,
  chooseSlot,
  initRoom,
  isMarkedDeleted,
  isMarkedEnding,
  isMarkedRemoved,
  isOverCapacity,
  listContext,
  listPins,
  lockedBy,
  markDeleted,
  markEnding,
  markRemoved,
  packState,
  peopleMap,
  readLocked,
  readRoomModel,
  readSettings,
  readSystemLine,
  timers,
  removedPeople,
  unpackState,
  upsertPerson,
  writeHost,
  writeLocked,
  type ContextItemView,
  type PinView,
  type PresentPerson,
  type RoomSettings,
  type SendPolicy,
  type SyncState,
  type Transport,
} from '@promptalong/core';
import { readModelChoice, type Provider, type RoomModelChoice } from '@promptalong/providers';
import { presenceHex } from '@promptalong/ui';
import { Awareness, removeAwarenessStates } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { LocalOnlyTransport } from '../realtime/local-transport';
import { HostDesk, type AskOutcome } from './host-desk';
import { sendPrompt, type Retry } from './send';
import type {
  ActionResult,
  RoomBackend,
  RoomInfo,
  SessionInfo,
  SessionKind,
  SessionResult,
  ReportInput,
} from '../backend/types';
import {
  readActivity,
  readUser,
  type Activity,
  type AwarenessUser,
  type PersonView,
} from './people';
import {
  SNAPSHOT_MAX_BYTES,
  SessionConn,
  type LocalStore,
  type SessionSnapshot,
} from './session-conn';

export { readUser, SNAPSHOT_MAX_BYTES };
export type { Activity, AwarenessUser, LocalStore, PersonView, SessionSnapshot };

/** A session as the room shows it: name, members and what is new in it for this person. */
export interface SessionView {
  id: string;
  name: string;
  isDefault: boolean;
  /** 'chat' = General, a plain group chat; 'prompt' = a shared prompt */
  kind: SessionKind;
  /** messages (chat) that name this person and are not read yet */
  mentions: number;
  members: string[];
  /** turns started or answered since this person last looked */
  unread: number;
  streaming: boolean;
  /** people who have it open now */
  viewers: string[];
}

export interface RoomSnapshot {
  state: SyncState;
  savedLocally: boolean;
  settings: RoomSettings | null;
  /** everyone in the room now, with the session each has open */
  people: PersonView[];
  me: AwarenessUser;
  full: boolean;
  /** everyone who ever wrote here (people of this room, also those who left) */
  roster: Record<string, RosterEntry>;
  /** the room's context items (every session gets them unless it switches one off) */
  context: ContextItemView[];
  /** the room's instructions, sent before everything else ('' = none) */
  systemLine: string;
  /** the room's default model (new sessions start with it) */
  model: RoomModelChoice;
  /** new people cannot join (people who already have a seat can come back) */
  locked: boolean;
  lockedBy: string | null;
  /** the room has a server: it can be locked, people can be removed, it is saved for later */
  managed: boolean;
  /** set when this person is out: removed by the host, or the room was deleted */
  ended: 'removed' | 'deleted' | null;
  /** the sessions this person may open (the host: all of them) */
  sessions: SessionView[];
  /** false until the session list has arrived */
  sessionsLoaded: boolean;
  /** the session on screen (null = none: this person is in no session) */
  activeId: string | null;
  /** answers kept for the whole room, newest first */
  pins: PinView[];
  /** set once the room is closed (ended by the host, or after days without use): read-only */
  closed: { at: number; reason: 'ended' | 'idle' } | null;
  /** this visit found the room unused for 4+ days: for how many whole days */
  quietDays: number | null;
}

/** A room nobody uses for this long closes (ADR-013); the notice shows from QUIET_NOTICE_MS. */
export const IDLE_CLOSE_MS = 5 * 24 * 3600 * 1000;
export const QUIET_NOTICE_MS = 4 * 24 * 3600 * 1000;
/** the host may be away this long before the next person takes over (the server decides) */
export const HOST_AWAY_MS = 60_000;
const ENDING_FLUSH_MS = 400;

export interface RosterEntry {
  name: string;
  slot: number;
}

export interface CreateOptions {
  name: string;
  sendPolicy: SendPolicy;
}

/** The room on the server, as create_room / join_room answered. */
export interface RoomAccess {
  backend: RoomBackend;
  room: RoomInfo;
  /** the colour slot the server gave this person (0 = none) */
  slot: number;
  /** timings (tests make them short) */
  heartbeatMs?: number;
  saveQuietMs?: number;
  saveMaxWaitMs?: number;
}

/** heartbeat of everyone but the host; the host beats twice as often (it must not look away) */
export const HEARTBEAT_MS = 30_000;
export const SAVE_QUIET_MS = 10_000;
export const SAVE_MAX_WAIT_MS = 30_000;
/** the shared-prompt session of a room that has no server (rooms on this device only, tests) */
export const LOCAL_SESSION_ID = 'general';
/** the General chat of a room on this device only */
export const LOCAL_CHAT_ID = 'chat';
const SNAPSHOT_ORIGIN = 'snapshot';

export interface RoomSessionDeps {
  code: string;
  pid: string;
  name: string;
  transport: Transport;
  /** live channel of a session in a room without a server (an in-page channel, in tests) */
  sessionTransport?: (sessionId: string) => Transport;
  /** the server side of the room; omitted for rooms that live on this device only */
  access?: RoomAccess;
  /** local persistence (y-indexeddb in the app; omitted in tests); `key` names the document */
  persist?: (doc: Y.Doc, key: string) => LocalStore;
  create?: CreateOptions;
  /**
   * Where this person sits in join order and which colour they ask for (tests set them).
   */
  joinedAt?: number;
  slot?: number;
  now?: () => number;
  /** shared-stream timings (tests make them short) */
  stream?: { claimMs?: number; beatMs?: number; staleMs?: number; flushMs?: number };
  /**
   * This page writes the shared prompt of a session that has none (default: in rooms without a
   * server; in tests, scripted pages may say no).
   */
  prepare?: boolean;
  /** the model to call instead of the session's (tests) */
  provider?: Provider;
  /** where to remember the open session between visits (sessionStorage in the app) */
  remember?: { get(key: string): string | null; set(key: string, value: string): void };
}

/**
 * One open room: the room document (people, room context, instructions, settings) with its
 * awareness and sync, the server seat, and one SessionConn per session this person may open. React
 * reads it through subscribe/getSnapshot (useSyncExternalStore).
 */
export class RoomSession {
  readonly doc = new Y.Doc();
  readonly awareness: Awareness;
  readonly sync: RoomSync;
  readonly code: string;
  private readonly deps: RoomSessionDeps;
  private store: LocalStore | null = null;
  private snapshot: RoomSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly conns = new Map<string, SessionConn>();
  private readonly desks = new Map<string, HostDesk>();
  private infos: SessionInfo[] = [];
  private started = false;
  private stopped = false;
  private heartbeat: (() => void) | null = null;
  private saveQuiet: ReturnType<typeof setTimeout> | null = null;
  private saveLatest: ReturnType<typeof setTimeout> | null = null;
  private unsaved = 0;
  private saving = false;
  private lastBeat = 0;
  private beatLater: ReturnType<typeof setTimeout> | null = null;
  private readonly dropped = new Set<string>();
  private sessionsRev = -1;
  private listing: Promise<void> | null = null;
  private relist = false;
  private lastSending = '';
  /** sessions this page created: their prompt is prepared here */
  private readonly madeHere = new Set<string>();
  private beats = 0;
  private hostAway: (() => void) | null = null;

  constructor(deps: RoomSessionDeps) {
    this.deps = deps;
    this.code = deps.code;
    this.awareness = new Awareness(this.doc);
    this.sync = new RoomSync(this.doc, this.awareness, deps.transport);
    const now = deps.now ?? Date.now;
    const remembered = peopleMap(this.doc).get(deps.pid);
    const room = deps.access?.room;
    // (server times are wall-clock times)
    const now0 = Date.now();
    const given = deps.access?.slot ?? deps.slot ?? 0;
    const slot = given > 0 ? given : (remembered?.slot ?? 0);
    const me: AwarenessUser = {
      pid: deps.pid,
      name: deps.name,
      slot,
      joinedAt: deps.joinedAt ?? now(),
      ...presenceHex(slot || 1),
    };
    this.snapshot = {
      state: this.sync.state,
      savedLocally: !deps.persist,
      settings: null,
      people: [],
      me,
      full: false,
      roster: {},
      context: [],
      systemLine: '',
      model: readModelChoice(undefined),
      locked: deps.access?.room.locked ?? false,
      lockedBy: null,
      managed: deps.access?.backend.server === true,
      ended: null,
      sessions: [],
      sessionsLoaded: false,
      activeId: null,
      pins: [],
      closed:
        room?.closedAt != null && room.closedReason
          ? { at: room.closedAt, reason: room.closedReason }
          : null,
      quietDays:
        room?.lastActiveAt != null &&
        room.closedAt == null &&
        now0 - room.lastActiveAt > QUIET_NOTICE_MS
          ? Math.floor((now0 - room.lastActiveAt) / (24 * 3600 * 1000))
          : null,
    };
  }

  private get managed(): RoomAccess | null {
    return this.deps.access?.backend.server ? this.deps.access : null;
  }

  /** this browser's participant id (the author id on text written here) */
  get pid(): string {
    return this.deps.pid;
  }

  /** the session on screen */
  get active(): SessionConn | null {
    const id = this.snapshot.activeId;
    return id ? (this.conns.get(id) ?? null) : null;
  }

  /** Resolves once the session list has been fetched (and again after each change). */
  sessionsReady(): Promise<void> {
    return this.listing ?? Promise.resolve();
  }

  /** an open session by id (every session this person may open is kept connected) */
  conn(id: string): SessionConn | null {
    return this.conns.get(id) ?? null;
  }

  /** every connected session, in list order */
  allConns(): SessionConn[] {
    return this.snapshot.sessions
      .map((s) => this.conns.get(s.id))
      .filter((c): c is SessionConn => c !== undefined);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const create = this.deps.create;
    if (this.deps.persist) {
      this.store = this.deps.persist(this.doc, `promptalong:room:${this.code}`);
      void this.store.whenSynced.then(() => {
        if (this.stopped) return;
        if (create) this.createRoom(create);
        this.reconcileSlot();
        this.update({ savedLocally: true });
      });
    } else if (create) {
      this.createRoom(create);
    }
    this.awareness.setLocalStateField('activity', 'idle');
    this.reconcileSlot();
    this.awareness.on('change', this.onAwareness);
    this.doc.getMap('settings').observe(this.onSettings);
    this.doc.getMap('people').observe(this.onSettings);
    this.doc.getMap('context').observeDeep(this.onSettings);
    this.doc.getMap('access').observe(this.onAccess);
    this.doc.getMap('sessions').observe(this.onSessionsSignal);
    this.doc.getMap('pins').observeDeep(this.onSettings);
    this.sync.onState(this.onSyncState);
    this.sync.connect();
    this.startServerSide(create !== undefined);
    void this.loadSessions();
    this.refresh();
  }

  private startServerSide(created: boolean): void {
    const access = this.managed;
    if (!access) return;
    this.doc.on('update', this.onDocUpdate);
    void this.beat();
    // every half beat for the host, every beat for everyone else
    this.heartbeat = timers.interval(
      () => {
        this.beats += 1;
        if (this.beats % 2 === 0 || this.isHost()) void this.beat();
      },
      (access.heartbeatMs ?? HEARTBEAT_MS) / 2,
    );
    if (created) {
      this.unsaved += 1;
      void Promise.resolve(this.store?.whenSynced).then(() => this.save());
    } else {
      void access.backend.loadSnapshot(access.room.id).then(async (stored) => {
        if (stored && !this.stopped) {
          Y.applyUpdate(this.doc, await unpackState(stored), SNAPSHOT_ORIGIN);
        }
      });
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.awareness.off('change', this.onAwareness);
    this.doc.getMap('settings').unobserve(this.onSettings);
    this.doc.getMap('people').unobserve(this.onSettings);
    this.doc.getMap('context').unobserveDeep(this.onSettings);
    this.doc.getMap('access').unobserve(this.onAccess);
    this.doc.getMap('sessions').unobserve(this.onSessionsSignal);
    this.doc.getMap('pins').unobserveDeep(this.onSettings);
    this.doc.off('update', this.onDocUpdate);
    this.heartbeat?.();
    if (this.beatLater) clearTimeout(this.beatLater);
    this.hostAway?.();
    if (this.saveQuiet) clearTimeout(this.saveQuiet);
    if (this.saveLatest) clearTimeout(this.saveLatest);
    for (const d of this.desks.values()) d.stop();
    this.desks.clear();
    for (const c of this.conns.values()) c.stop();
    this.conns.clear();
    const access = this.managed;
    if (access && !this.snapshot.ended) {
      // the room copy goes with the request that gives the seat back (one request is certain)
      const state =
        this.unsaved > 0 && this.isWriter() ? Y.encodeStateAsUpdate(this.doc) : undefined;
      access.backend.leave(
        access.room.id,
        state && state.length <= SNAPSHOT_MAX_BYTES ? state : undefined,
      );
    }
    this.sync.destroy();
    this.awareness.destroy();
    void this.store?.destroy();
    this.doc.destroy();
    this.listeners.clear();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RoomSnapshot => this.snapshot;

  /** The editor reports what this person is doing (people list, strands). */
  setActivity(activity: Activity): void {
    this.active?.setActivity(activity);
  }

  rename(name: string): void {
    this.publishMe({ ...this.snapshot.me, name });
  }

  // -------------------------------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------------------------------

  /** Opens a session on screen; the others stay connected in the background. */
  setActive(id: string): void {
    if (!this.conns.has(id) || this.snapshot.activeId === id) return;
    for (const [cid, c] of this.conns) c.setVisible(cid === id);
    this.deps.remember?.set(`promptalong:active:${this.code}`, id);
    this.awareness.setLocalStateField('viewing', id);
    this.update({ activeId: id });
    this.refresh(); // this person's own row says where they are
    this.refreshSessions();
  }

  /** Host: a new session with these people (1-8, each with a seat). Opens it here. */
  async createSession(name: string, members: string[]): Promise<SessionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.createSession(access.room.id, name, members);
    if (!res.ok || this.stopped) return res;
    this.madeHere.add(res.session.id);
    this.signalSessions();
    await this.loadSessions();
    const conn = this.conns.get(res.session.id);
    if (conn) {
      void conn.save(true);
      this.setActive(res.session.id);
    }
    return res;
  }

  /** Host: rename a session or replace its members. */
  async updateSession(
    id: string,
    patch: { name?: string; members?: string[] },
  ): Promise<SessionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.updateSession(id, patch);
    if (res.ok && !this.stopped) {
      this.signalSessions();
      await this.loadSessions();
    }
    return res;
  }

  /** Tells every open page at once that the session list changed (the server is the judge). */
  private signalSessions(): void {
    const map = this.doc.getMap<number>('sessions');
    map.set('rev', (map.get('rev') ?? 0) + 1);
  }

  private readonly onSessionsSignal = (_e: Y.YMapEvent<unknown>, tr: Y.Transaction) => {
    if (!tr.local) void this.loadSessions();
  };

  /** Fetches the session list (one request at a time; a change meanwhile asks again). */
  private loadSessions(): Promise<void> {
    if (this.listing) {
      this.relist = true;
      return this.listing;
    }
    this.listing = this.fetchSessions().finally(() => {
      this.listing = null;
      if (this.relist && !this.stopped) {
        this.relist = false;
        void this.loadSessions();
      }
    });
    return this.listing;
  }

  private async fetchSessions(): Promise<void> {
    const access = this.managed;
    let infos: SessionInfo[];
    if (access) {
      const res = await access.backend.listSessions(access.room.id);
      if (this.stopped || !res.ok) return;
      this.sessionsRev = res.rev;
      infos = res.sessions;
    } else {
      const prompt: SessionInfo = {
        id: LOCAL_SESSION_ID,
        roomId: this.code,
        name: readSettings(this.doc)?.name ?? 'This room',
        isDefault: true,
        kind: 'prompt',
        members: [this.deps.pid],
        createdAt: '',
      };
      // an in-page room (tests) has its one shared prompt; a room on this device has General too
      infos = this.deps.sessionTransport
        ? [prompt]
        : [
            {
              id: LOCAL_CHAT_ID,
              roomId: this.code,
              name: 'General',
              isDefault: true,
              kind: 'chat',
              members: [this.deps.pid],
              createdAt: '',
            },
            prompt,
          ];
    }
    this.infos = infos;
    this.applySessions();
  }

  /** Opens connections for new sessions, closes the ones this person lost. */
  private applySessions(): void {
    const ids = new Set(this.infos.map((s) => s.id));
    for (const [id, c] of this.conns) {
      if (!ids.has(id)) {
        this.desks.get(id)?.stop();
        this.desks.delete(id);
        c.stop();
        this.conns.delete(id);
      }
    }
    for (const info of this.infos) {
      if (!this.conns.has(info.id)) this.conns.set(info.id, this.openConn(info));
    }
    let active = this.snapshot.activeId;
    if (!active || !ids.has(active)) {
      const remembered = this.deps.remember?.get(`promptalong:active:${this.code}`) ?? null;
      const mine = (s: SessionInfo) => s.members.includes(this.deps.pid);
      // General first: plan there, then prompt in the room's session
      active =
        (remembered && ids.has(remembered) ? remembered : null) ??
        this.infos.find((s) => s.isDefault && s.kind === 'chat' && mine(s))?.id ??
        this.infos.find((s) => s.isDefault && mine(s))?.id ??
        this.infos.find(mine)?.id ??
        this.infos[0]?.id ??
        null;
    }
    if (active) {
      for (const [cid, c] of this.conns) c.setVisible(cid === active);
      this.awareness.setLocalStateField('viewing', active);
    }
    this.update({ activeId: active, sessionsLoaded: true });
    this.refresh();
    this.refreshSessions();
  }

  private openConn(info: SessionInfo): SessionConn {
    const access = this.managed;
    const persist = this.deps.persist;
    const transport = access
      ? access.backend.sessionTransport(access.room, info.id)
      : (this.deps.sessionTransport?.(info.id) ?? new LocalOnlyTransport());
    const conn: SessionConn = new SessionConn({
      id: info.id,
      pid: this.deps.pid,
      transport,
      room: this.doc,
      me: () => this.snapshot.me,
      kind: info.kind,
      rivals: () => this.otherTabs(),
      onSent: () => {
        const access = this.managed;
        if (access) access.backend.noteSend(access.room.id);
      },
      onAnswer: (note) => {
        this.managed?.backend.noteAnswer(this.managed.room.id, note);
      },
      // the room's own session takes over a conversation kept in an older room copy
      isDefault: info.isDefault && info.kind === 'prompt',
      // the page that made the session prepares its prompt; otherwise the host's page
      preparer: () =>
        this.madeHere.has(info.id) ||
        readSettings(this.doc)?.hostPid === this.deps.pid ||
        (!access && (this.deps.prepare ?? true)),
      ...(persist
        ? { persist: (doc: Y.Doc) => persist(doc, `promptalong:session:${this.code}:${info.id}`) }
        : {}),
      ...(access
        ? {
            server: {
              load: () => access.backend.loadSessionSnapshot(info.id),
              save: (state: Uint8Array) => access.backend.saveSessionSnapshot(info.id, state),
              saveOnLeave: (state: Uint8Array) => {
                access.backend.saveSessionOnLeave(info.id, state);
              },
              ...(access.saveQuietMs !== undefined ? { quietMs: access.saveQuietMs } : {}),
              ...(access.saveMaxWaitMs !== undefined ? { maxWaitMs: access.saveMaxWaitMs } : {}),
            },
          }
        : {}),
      ...(this.deps.now ? { now: this.deps.now } : {}),
      ...(this.deps.stream ? { stream: this.deps.stream } : {}),
      onActivity: (activity) => {
        if (this.stopped || !conn.isVisible) return;
        this.awareness.setLocalStateField('activity', activity === 'sending' ? 'idle' : activity);
        this.refresh();
      },
      onChange: () => {
        // someone started or finished sending: the room's people list shows it
        const sending = this.sendingPids().join(',');
        if (sending !== this.lastSending) {
          this.lastSending = sending;
          this.refresh();
        }
        this.refreshSessions();
        for (const l of this.listeners) l();
        // an answer just ended: the notes on a long conversation may be due
        const streaming = conn.getSnapshot().streaming;
        if (wasStreaming && !streaming) void this.desks.get(info.id)?.remember();
        wasStreaming = streaming;
      },
    });
    let wasStreaming = false;
    if (info.kind === 'prompt') {
      this.desks.set(
        info.id,
        new HostDesk(conn, {
          pid: this.deps.pid,
          roomDoc: this.doc,
          isHost: () => this.isHost(),
          sendPolicy: () => readSettings(this.doc)?.sendPolicy ?? 'everyone',
          removed: () => removedPeople(this.doc),
          ...(this.deps.provider ? { provider: this.deps.provider } : {}),
        }),
      );
    }
    conn.start();
    return conn;
  }

  /** The session list with what is new in each. */
  private refreshSessions(): void {
    if (this.stopped) return;
    const viewing = new Map<string, string[]>();
    this.awareness.getStates().forEach((state) => {
      const user = readUser(state.user);
      const v = typeof state.viewing === 'string' ? state.viewing : null;
      if (!user || !v) return;
      viewing.set(v, [...(viewing.get(v) ?? []), user.pid]);
    });
    const localName = this.managed ? null : readSettings(this.doc)?.name;
    const sessions: SessionView[] = this.infos.map((info) => {
      const s = this.conns.get(info.id)?.getSnapshot();
      return {
        id: info.id,
        name: info.id === LOCAL_SESSION_ID && localName ? localName : info.name,
        isDefault: info.isDefault,
        kind: info.kind,
        mentions: s?.mentions ?? 0,
        members: info.members,
        unread: s?.unread ?? 0,
        streaming: s?.streaming ?? false,
        viewers: [...new Set(viewing.get(info.id) ?? [])],
      };
    });
    this.update({ sessions });
  }

  /**
   * Presses Send in a session. Only the host has the key, so the model is always called by the
   * host's page: directly when this is the host, by asking it otherwise.
   */
  async send(
    conn: SessionConn,
    retry?: Retry,
    tokens?: (text: string) => { tokens: number; exact: boolean } | null,
  ): Promise<AskOutcome> {
    const desk = this.desks.get(conn.id);
    if (!this.isHost() && desk) return desk.ask(this.snapshot.me.name, retry);
    const res = await sendPrompt(conn, retry, tokens, this.deps.provider);
    if (res.ok) return res;
    return {
      ok: false,
      reason: res.reason === 'lost' ? 'busy' : res.reason,
      ...(res.holder ? { holder: res.holder.name } : {}),
    };
  }

  /** this person's other tabs and devices in the room (they hold the same key) */
  private otherTabs(): number {
    let n = 0;
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId !== this.awareness.clientID && readUser(state.user)?.pid === this.deps.pid) n++;
    });
    return n;
  }

  // -------------------------------------------------------------------------------------------
  // Host powers
  // -------------------------------------------------------------------------------------------

  async setLocked(locked: boolean): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.setLocked(access.room.id, locked);
    if (res.ok && !this.stopped) writeLocked(this.doc, locked, this.deps.pid);
    return res;
  }

  async removePerson(pid: string): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.removeMember(access.room.id, pid);
    if (res.ok && !this.stopped) {
      markRemoved(this.doc, pid);
      this.signalSessions();
      void this.loadSessions();
    }
    return res;
  }

  async makeHost(pid: string): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.transferHost(access.room.id, pid);
    if (res.ok && !this.stopped) {
      writeHost(this.doc, pid);
      this.signalSessions(); // the new host sees every session, the old one only their own
      void this.loadSessions();
    }
    return res;
  }

  /**
   * Host leaving: hands the room to `pid` first; only when that worked is the seat given back
   * (ADR-013). The caller leaves the page.
   */
  async handOverAndLeave(pid: string): Promise<ActionResult> {
    const res = await this.makeHost(pid);
    if (res.ok) this.stop();
    return res;
  }

  /** Host: ends the room for everyone (read-only from now on, deleted 30 days later). */
  async endRoom(): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    // the closed room's channel passes nothing on: tell everyone first, the server decides
    markEnding(this.doc);
    // (a moment for the mark to go out: once the room is closed its channel passes nothing on)
    await new Promise((resolve) => setTimeout(resolve, ENDING_FLUSH_MS));
    const res = await access.backend.endRoom(access.room.id);
    if (res.ok && !this.stopped) {
      this.update({ closed: { at: Date.now(), reason: 'ended' } });
      void this.beat();
    }
    return res;
  }

  /** Tells the site's admin about this room or a person in it. */
  async report(report: ReportInput): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    return access.backend.reportRoom(access.room.id, report);
  }

  /** Whether voice calls are on for the site right now (and counts this one). */
  async callAllowed(): Promise<boolean> {
    const access = this.managed;
    if (!access) return true;
    const res = await access.backend.noteCall(access.room.id);
    // (a busy or unreachable server is no reason to refuse people who can already talk here)
    return res.ok || res.reason !== 'closed';
  }

  isHost(): boolean {
    return readSettings(this.doc)?.hostPid === this.deps.pid;
  }

  async deleteRoom(): Promise<ActionResult> {
    const access = this.managed;
    if (!access) return { ok: false, reason: 'unavailable' };
    const res = await access.backend.deleteRoom(access.room.id);
    if (res.ok && !this.stopped) {
      markDeleted(this.doc);
      this.end('deleted');
    }
    return res;
  }

  // -------------------------------------------------------------------------------------------
  // The room copy on the server and the heartbeat
  // -------------------------------------------------------------------------------------------

  private readonly onDocUpdate = (_update: Uint8Array, origin: unknown) => {
    if (origin === SNAPSHOT_ORIGIN) return;
    this.unsaved += 1;
    this.scheduleSave();
  };

  private isWriter(): boolean {
    const me = this.snapshot.me;
    return this.others().every(
      (p) => me.joinedAt < p.joinedAt || (me.joinedAt === p.joinedAt && me.pid < p.pid),
    );
  }

  private scheduleSave(): void {
    const access = this.managed;
    if (!access || this.stopped || this.unsaved === 0 || !this.isWriter()) return;
    if (this.saveQuiet) clearTimeout(this.saveQuiet);
    this.saveQuiet = setTimeout(() => {
      void this.save();
    }, access.saveQuietMs ?? SAVE_QUIET_MS);
    this.saveLatest ??= setTimeout(() => {
      void this.save();
    }, access.saveMaxWaitMs ?? SAVE_MAX_WAIT_MS);
  }

  private async save(): Promise<void> {
    if (this.saveQuiet) clearTimeout(this.saveQuiet);
    if (this.saveLatest) clearTimeout(this.saveLatest);
    this.saveQuiet = this.saveLatest = null;
    const access = this.managed;
    if (!access || this.stopped || this.saving || this.unsaved === 0 || !this.isWriter()) return;
    const upTo = this.unsaved;
    this.saving = true;
    const packed = await packState(Y.encodeStateAsUpdate(this.doc));
    const res =
      packed.length <= SNAPSHOT_MAX_BYTES && !this.isStopped()
        ? await access.backend.saveSnapshot(access.room.id, packed)
        : null;
    this.saving = false;
    if (res?.ok) this.unsaved -= upTo;
    if (this.unsaved > 0 && res !== null && (res.ok || res.reason === 'offline')) {
      this.scheduleSave();
    }
  }

  private async beat(): Promise<void> {
    const access = this.managed;
    if (!access || this.stopped || this.snapshot.ended) return;
    const now = Date.now();
    const wait = this.lastBeat + 1000 - now;
    if (wait > 0) {
      this.beatLater ??= setTimeout(() => {
        this.beatLater = null;
        void this.beat();
      }, wait);
      return;
    }
    this.lastBeat = now;
    const res = await access.backend.touch(access.room.id);
    if (this.isStopped()) return;
    if (!res.ok) {
      if (res.reason === 'removed') this.end('removed');
      else if (res.reason === 'not-member') this.end('deleted');
      return;
    }
    if (res.room.sessionsRev !== this.sessionsRev && this.sessionsRev !== -1) {
      void this.loadSessions();
    }
    if (res.room.closedAt !== null && res.room.closedReason && !this.snapshot.closed) {
      this.update({ closed: { at: res.room.closedAt, reason: res.room.closedReason } });
    }
    if (res.room.hostUid === this.deps.pid && readSettings(this.doc) && !this.snapshot.closed) {
      writeHost(this.doc, this.deps.pid);
      writeLocked(this.doc, res.room.locked, lockedBy(this.doc) ?? this.deps.pid);
    }
  }

  /**
   * The host is not in the room right now: after HOST_AWAY_MS ask the server once more, so the
   * next person (if that is this page) takes over at once instead of at the next heartbeat.
   */
  private watchHost(): void {
    if (!this.managed || this.stopped || this.snapshot.closed) return;
    const hostPid = readSettings(this.doc)?.hostPid;
    const away =
      hostPid !== undefined &&
      hostPid !== this.deps.pid &&
      !this.others().some((p) => p.pid === hostPid) &&
      this.sync.state !== 'connecting' &&
      this.sync.state !== 'offline';
    if (!away) {
      this.hostAway?.();
      this.hostAway = null;
      return;
    }
    this.hostAway ??= timers.timeout(() => {
      this.hostAway = null;
      void this.beat();
    }, HOST_AWAY_MS + 1500);
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private end(reason: 'removed' | 'deleted'): void {
    if (this.snapshot.ended) return;
    this.heartbeat?.();
    if (this.beatLater) clearTimeout(this.beatLater);
    this.heartbeat = this.beatLater = null;
    this.update({ ended: reason });
    this.sync.destroy();
    for (const c of this.conns.values()) c.sync.destroy();
  }

  private readonly onAccess = () => {
    for (const pid of removedPeople(this.doc)) {
      if (this.dropped.has(pid) || pid === this.deps.pid) continue;
      this.dropped.add(pid);
      const clients: number[] = [];
      this.awareness.getStates().forEach((state, clientId) => {
        if (readUser(state.user)?.pid === pid) clients.push(clientId);
      });
      if (clients.length > 0) removeAwarenessStates(this.awareness, clients, 'removed');
    }
    this.refresh();
    if (isMarkedRemoved(this.doc, this.deps.pid) || isMarkedDeleted(this.doc)) void this.beat();
    if (isMarkedEnding(this.doc) && !this.snapshot.closed && !this.endingChecks) {
      // the mark is written just before the host asks the server: ask now and a moment later
      this.endingChecks = true;
      void this.beat();
      for (const ms of [1500, 5000]) {
        setTimeout(() => {
          if (!this.stopped && !this.snapshot.closed) void this.beat();
        }, ms);
      }
    }
  };

  private endingChecks = false;

  private createRoom(create: CreateOptions): void {
    initRoom(this.doc, {
      name: create.name,
      sendPolicy: create.sendPolicy,
      hostPid: this.deps.pid,
      createdAt: (this.deps.now ?? Date.now)(),
    });
  }

  private readonly onAwareness = () => {
    this.reconcileSlot();
    this.refresh();
    this.refreshSessions();
    this.scheduleSave();
    this.watchHost();
  };

  private readonly onSettings = () => {
    this.refresh();
    this.refreshSessions();
    this.watchHost();
    for (const c of this.conns.values()) c.refresh();
    // (this page may just have become the host's)
    for (const d of this.desks.values()) d.onAsks();
  };

  private readonly onSyncState = (state: SyncState) => {
    if (state === 'connecting' && this.started) void this.beat();
    this.reconcileSlot();
    this.refresh();
    if (state === 'offline') this.update({ state });
  };

  private others(): PersonView[] {
    const byPid = new Map<string, PersonView>();
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId === this.awareness.clientID) return;
      const user = readUser(state.user);
      if (!user || user.pid === this.deps.pid) return;
      const view: PersonView = {
        ...user,
        me: false,
        activity: readActivity(state.activity),
        host: false,
        viewing: typeof state.viewing === 'string' ? state.viewing.slice(0, 64) : null,
      };
      const existing = byPid.get(user.pid);
      if (!existing || user.joinedAt < existing.joinedAt) byPid.set(user.pid, view);
    });
    return [...byPid.values()];
  }

  private reconcileSlot(): void {
    if (this.stopped) return;
    const me = this.snapshot.me;
    const others: PresentPerson[] = this.others();
    const remembered = peopleMap(this.doc).get(this.deps.pid)?.slot ?? 0;
    const slot = chooseSlot(
      { pid: me.pid, slot: me.slot || remembered, joinedAt: me.joinedAt },
      others,
    );
    if (slot !== me.slot || !this.awareness.getLocalState()?.user) {
      this.publishMe({ ...me, slot, ...presenceHex(slot) });
    }
  }

  private publishMe(me: AwarenessUser): void {
    this.snapshot = { ...this.snapshot, me };
    this.awareness.setLocalStateField('user', me);
    const record = peopleMap(this.doc).get(me.pid);
    upsertPerson(this.doc, me.pid, {
      name: me.name,
      slot: me.slot,
      joinedAt: record?.joinedAt ?? me.joinedAt,
    });
    for (const c of this.conns.values()) c.publishMe();
  }

  private refresh(): void {
    if (this.stopped) return;
    const settings = readSettings(this.doc);
    const me = this.snapshot.me;
    const others = this.others();
    const state = this.sync.state;
    const full =
      this.snapshot.full ||
      (state !== 'connecting' && state !== 'offline' && isOverCapacity(me, others));
    const sending = new Set(this.sendingPids());
    const people: PersonView[] = [
      {
        ...me,
        me: true,
        activity: readActivity(this.awareness.getLocalState()?.activity),
        host: false,
        viewing: this.snapshot.activeId,
      },
      ...others,
    ]
      .sort((a, b) => a.joinedAt - b.joinedAt || (a.pid < b.pid ? -1 : 1))
      .map((p) => ({
        ...p,
        host: settings?.hostPid === p.pid,
        ...(sending.has(p.pid) ? { activity: 'sending' as const } : {}),
      }));
    const wasFull = this.snapshot.full;
    const roster: Record<string, RosterEntry> = {};
    peopleMap(this.doc).forEach((rec, pid) => {
      if (typeof rec === 'object' && typeof rec.name === 'string' && typeof rec.slot === 'number') {
        roster[pid] = { name: rec.name, slot: rec.slot };
      }
    });
    for (const p of people) roster[p.pid] = { name: p.name, slot: p.slot };
    this.update({
      state,
      settings,
      people,
      full,
      roster,
      context: listContext(this.doc),
      systemLine: readSystemLine(this.doc),
      model: readModelChoice(readRoomModel(this.doc)),
      locked: this.managed ? readLocked(this.doc) || this.initiallyLocked() : false,
      lockedBy: lockedBy(this.doc),
      pins: listPins(this.doc),
    });
    if (full && !wasFull) this.leaveBecauseFull();
  }

  /** who is sending in any session now */
  private sendingPids(): string[] {
    const pids: string[] = [];
    for (const c of this.conns.values()) {
      const pid = c.getSnapshot().lock?.pid;
      if (pid) pids.push(pid);
    }
    return pids.sort();
  }

  private initiallyLocked(): boolean {
    return this.deps.access?.room.locked === true && lockedBy(this.doc) === null;
  }

  private leaveBecauseFull(): void {
    if (this.stopped) return;
    this.sync.destroy();
    for (const c of this.conns.values()) c.sync.destroy();
  }

  private update(patch: Partial<RoomSnapshot>): void {
    const next = { ...this.snapshot, ...patch };
    const changed = (Object.keys(patch) as (keyof RoomSnapshot)[]).some(
      (k) => !shallowEqual(next[k], this.snapshot[k]),
    );
    if (!changed) return;
    this.snapshot = next;
    for (const l of this.listeners) l();
  }
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

export type { SessionInfo };
