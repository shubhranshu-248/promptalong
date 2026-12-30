import { ChunkedTransport, type Transport } from '@promptalong/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseTransport } from '../realtime/supabase-transport';
import {
  fromBase64,
  KEEPALIVE_MAX_BODY,
  readActionResult,
  readJoinResult,
  readSessionResult,
  readSessionsResult,
  readTouchResult,
  toBase64,
  type ActionResult,
  type AnswerNote,
  type ContactInput,
  type JoinResult,
  type ReportInput,
  type RoomBackend,
  type RoomInfo,
  type SessionResult,
  type SessionsResult,
  type TouchResult,
} from './types';

/**
 * The Supabase project (ADR-006): anonymous sign-in gives every browser a real user id, rooms are
 * created and joined through SQL functions, and the room channel is private (members only).
 * supabase-js is loaded on first use, so it is not part of the first-load bundle.
 */
export class SupabaseBackend implements RoomBackend {
  readonly server = true;
  private client: Promise<SupabaseClient> | null = null;
  private signIn: Promise<string | null> | null = null;
  /** the last access token seen, for the "page is closing" call that cannot wait */
  private token: string | null = null;

  constructor(
    private readonly url: string,
    private readonly key: string,
    /** how the client is made (tests pass a stand-in) */
    private readonly load: () => Promise<SupabaseClient> = () =>
      import('@supabase/supabase-js').then(({ createClient }) =>
        createClient(url, key, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storageKey: 'promptalong:auth',
          },
          realtime: { params: { eventsPerSecond: 40 } },
        }),
      ),
  ) {}

  getClient(): Promise<SupabaseClient> {
    this.client ??= this.load().then((client) => {
      client.auth.onAuthStateChange((_event, session) => {
        this.token = session?.access_token ?? null;
      });
      return client;
    });
    return this.client;
  }

  uid(): Promise<string | null> {
    this.signIn ??= this.ensureUser().then((uid) => {
      // a failed sign-in may be tried again later (offline, rate limit)
      if (uid === null) this.signIn = null;
      return uid;
    });
    return this.signIn;
  }

  async accessToken(): Promise<string | null> {
    if ((await this.uid()) === null) return null;
    const { data } = await (await this.getClient()).auth.getSession();
    return data.session?.access_token ?? null;
  }

  async createRoom(input: {
    code: string;
    name: string;
    displayName: string;
  }): Promise<JoinResult> {
    const res = await this.rpc('create_room', {
      p_code: input.code,
      p_name: input.name,
      p_display_name: input.displayName,
    });
    return res.offline ? { ok: false, reason: 'offline' } : readJoinResult(res.data);
  }

  async joinRoom(code: string, displayName: string): Promise<JoinResult> {
    const res = await this.rpc('join_room', { p_code: code, p_display_name: displayName });
    return res.offline ? { ok: false, reason: 'offline' } : readJoinResult(res.data);
  }

  async touch(roomId: string): Promise<TouchResult> {
    const res = await this.rpc('touch_room', { p_room: roomId });
    return res.offline ? { ok: false, reason: 'offline' } : readTouchResult(res.data);
  }

  leave(roomId: string, state?: Uint8Array): void {
    if (!this.token) return;
    const body = JSON.stringify({ p_room: roomId, ...(state ? { p_state: toBase64(state) } : {}) });
    // the page may be closing: a keepalive request outlives it, supabase-js calls may not
    void fetch(`${this.url}/rest/v1/rpc/leave_room`, {
      method: 'POST',
      keepalive: body.length < KEEPALIVE_MAX_BODY,
      headers: {
        'content-type': 'application/json',
        apikey: this.key,
        authorization: `Bearer ${this.token}`,
      },
      body,
    }).catch(() => undefined);
  }

  setLocked(roomId: string, locked: boolean): Promise<ActionResult> {
    return this.action('set_room_locked', { p_room: roomId, p_locked: locked });
  }

  removeMember(roomId: string, uid: string): Promise<ActionResult> {
    return this.action('remove_member', { p_room: roomId, p_uid: uid });
  }

  transferHost(roomId: string, uid: string): Promise<ActionResult> {
    return this.action('transfer_host', { p_room: roomId, p_uid: uid });
  }

  acceptTerms(version: string): Promise<ActionResult> {
    return this.action('accept_terms', { p_version: version });
  }

  submitContact(input: ContactInput): Promise<ActionResult> {
    return this.action('submit_contact', {
      p_kind: input.kind,
      p_name: input.name,
      p_email: input.email,
      p_message: input.message,
    });
  }

  noteSend(roomId: string): void {
    void this.rpc('note_send', { p_room: roomId });
  }

  noteAnswer(roomId: string, note: AnswerNote): void {
    void this.rpc('note_answer', {
      p_room: roomId,
      p_provider: note.provider,
      p_model: note.model,
      p_ok: note.ok,
      p_input: Math.round(note.input),
      p_output: Math.round(note.output),
      p_first_ms: note.firstMs === null ? null : Math.round(note.firstMs),
      p_total_ms: Math.round(note.totalMs),
    });
  }

  noteCall(roomId: string): Promise<ActionResult> {
    return this.action('note_call', { p_room: roomId });
  }

  reportRoom(roomId: string, report: ReportInput): Promise<ActionResult> {
    return this.action('report_room', {
      p_room: roomId,
      p_category: report.category,
      p_message: report.message,
      p_person: report.person ?? null,
    });
  }

  reportError(error: { id: string; message: string; place: string; browser: string }): void {
    void this.rpc('report_error', {
      p_id: error.id,
      p_message: error.message,
      p_place: error.place,
      p_browser: error.browser,
    });
  }

  endRoom(roomId: string): Promise<ActionResult> {
    return this.action('end_room', { p_room: roomId });
  }

  deleteRoom(roomId: string): Promise<ActionResult> {
    return this.action('delete_room', { p_room: roomId });
  }

  async loadSnapshot(roomId: string): Promise<Uint8Array | null> {
    const res = await this.rpc('load_snapshot', { p_room: roomId });
    const data = res.data as { state?: unknown } | null;
    return typeof data?.state === 'string' ? fromBase64(data.state) : null;
  }

  saveSnapshot(roomId: string, state: Uint8Array): Promise<ActionResult> {
    return this.action('save_snapshot', { p_room: roomId, p_state: toBase64(state) });
  }

  transport(room: RoomInfo): Transport {
    // big changes go in parts: a broadcast may be at most 256 KB on the free plan
    return new ChunkedTransport(new SupabaseTransport(() => this.getClient(), `room:${room.id}`));
  }

  async listSessions(roomId: string): Promise<SessionsResult> {
    const res = await this.rpc('list_sessions', { p_room: roomId });
    return res.offline ? { ok: false, reason: 'offline' } : readSessionsResult(res.data);
  }

  async createSession(roomId: string, name: string, members: string[]): Promise<SessionResult> {
    const res = await this.rpc('create_session', {
      p_room: roomId,
      p_name: name,
      p_members: members,
    });
    return res.offline ? { ok: false, reason: 'offline' } : readSessionResult(res.data);
  }

  async updateSession(
    sessionId: string,
    patch: { name?: string; members?: string[] },
  ): Promise<SessionResult> {
    const res = await this.rpc('update_session', {
      p_session: sessionId,
      p_name: patch.name ?? null,
      p_members: patch.members ?? null,
    });
    return res.offline ? { ok: false, reason: 'offline' } : readSessionResult(res.data);
  }

  async loadSessionSnapshot(sessionId: string): Promise<Uint8Array | null> {
    const res = await this.rpc('load_session_snapshot', { p_session: sessionId });
    const data = res.data as { state?: unknown } | null;
    return typeof data?.state === 'string' ? fromBase64(data.state) : null;
  }

  saveSessionSnapshot(sessionId: string, state: Uint8Array): Promise<ActionResult> {
    return this.action('save_session_snapshot', { p_session: sessionId, p_state: toBase64(state) });
  }

  saveSessionOnLeave(sessionId: string, state: Uint8Array): void {
    if (!this.token) return;
    const body = JSON.stringify({ p_session: sessionId, p_state: toBase64(state) });
    void fetch(`${this.url}/rest/v1/rpc/save_session_snapshot`, {
      method: 'POST',
      keepalive: body.length < KEEPALIVE_MAX_BODY,
      headers: {
        'content-type': 'application/json',
        apikey: this.key,
        authorization: `Bearer ${this.token}`,
      },
      body,
    }).catch(() => undefined);
  }

  sessionTransport(_room: RoomInfo, sessionId: string): Transport {
    return new ChunkedTransport(
      new SupabaseTransport(() => this.getClient(), `session:${sessionId}`),
    );
  }

  private async ensureUser(): Promise<string | null> {
    try {
      const client = await this.getClient();
      const current = await client.auth.getSession();
      if (current.data.session) {
        this.token = current.data.session.access_token;
        return current.data.session.user.id;
      }
      const created = await client.auth.signInAnonymously();
      if (created.error || !created.data.session || !created.data.user) return null;
      this.token = created.data.session.access_token;
      return created.data.user.id;
    } catch {
      return null;
    }
  }

  private async action(fn: string, args: Record<string, unknown>): Promise<ActionResult> {
    const res = await this.rpc(fn, args);
    return res.offline ? { ok: false, reason: 'offline' } : readActionResult(res.data);
  }

  /** Calls a SQL function as the signed-in user. `offline` = the request did not get through. */
  private async rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; offline: boolean }> {
    try {
      if ((await this.uid()) === null) return { data: null, offline: !navigator.onLine };
      const client = await this.getClient();
      const res = await client.rpc(fn, args);
      if (res.error) {
        // PostgREST answers have a code; a failed fetch does not
        return { data: null, offline: !res.error.code };
      }
      const data: unknown = res.data;
      return { data, offline: false };
    } catch {
      return { data: null, offline: true };
    }
  }
}
