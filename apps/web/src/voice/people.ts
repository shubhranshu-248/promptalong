import { readUser } from '../room/people';
import type { SessionConn } from '../room/session-conn';

export const CALL_MAX = 5;

/** what each page in a call says about itself (awareness field "voice") */
export interface VoiceState {
  id: string;
  pid: string;
  since: number;
  muted: boolean;
  /** keeps their voice out of the written transcript */
  skip: boolean;
}

function readVoice(value: unknown): VoiceState | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.pid !== 'string' || typeof v.since !== 'number') {
    return null;
  }
  return {
    id: v.id.slice(0, 64),
    pid: v.pid.slice(0, 64),
    since: v.since,
    muted: v.muted === true,
    skip: v.skip === true,
  };
}

/** Everyone in a session's call, first come first; only the first five count. */
export function inCall(conn: SessionConn): VoiceState[] {
  const out: VoiceState[] = [];
  conn.awareness.getStates().forEach((state) => {
    const v = readVoice(state.voice);
    if (v) out.push(v);
  });
  return out.sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
}

/** Who has this page open in the session (in the call or not). */
export function pageOwner(conn: SessionConn, page: string): string | null {
  for (const state of conn.awareness.getStates().values()) {
    if (state.page === page) return readUser(state.user)?.pid ?? null;
    const v = readVoice(state.voice);
    if (v?.id === page) return v.pid;
  }
  return null;
}
