import { observeTranscript, readTranscript, transcriptLines } from '@promptalong/core';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RoomSession, RoomSnapshot } from '../room/session';
import type { SessionConn } from '../room/session-conn';
import type { CallEnd, CallSnapshot, VoiceCall } from './call';
import { inCall, type VoiceState } from './people';
import type { Transcriber } from './transcriber';

const ENDED: Record<CallEnd, string | null> = {
  left: null,
  closed: null,
  removed: 'The host took you out of the call.',
  full: 'The call is full (5 of 5).',
  'no-mic': 'The microphone is blocked. Allow it for this site in your browser, then join again.',
  'no-device': 'The microphone is not available: it was not found, or another app is using it.',
  off: 'Voice calls are switched off right now.',
};

const never = () => () => undefined;
const nothing = () => null;

export interface Voice {
  call: VoiceCall | null;
  snap: CallSnapshot | null;
  /** who is in the call of the session on screen */
  here: VoiceState[];
  join: () => void;
  leave: () => void;
  transcript: { on: boolean; engine: 'host' | 'each'; lines: number } | null;
  toggleTranscript: () => void;
}

export const callsSupported = (): boolean =>
  typeof RTCPeerConnection !== 'undefined' &&
  typeof navigator !== 'undefined' &&
  'mediaDevices' in navigator;

/** The call this page is in (it goes on while the person reads another session). */
export function useVoice(
  session: RoomSession,
  snap: RoomSnapshot,
  conn: SessionConn,
  allowed: boolean,
  say: (text: string) => void,
): Voice {
  const [call, setCall] = useState<VoiceCall | null>(null);
  const [here, setHere] = useState<VoiceState[]>([]);
  const [, redraw] = useState(0);
  const writer = useRef<Transcriber | null>(null);
  const joining = useRef(false);
  const latest = useRef({ snap, say });
  useEffect(() => {
    latest.current = { snap, say };
  }, [snap, say]);
  const callSnap = useSyncExternalStore<CallSnapshot | null>(
    call?.subscribe ?? never,
    call?.getSnapshot ?? nothing,
  );

  useEffect(() => {
    let last = '';
    const read = () => {
      const now = inCall(conn);
      const sig = JSON.stringify(now);
      if (sig === last) return;
      last = sig;
      setHere(now);
    };
    read();
    conn.awareness.on('change', read);
    return () => {
      conn.awareness.off('change', read);
    };
  }, [conn]);

  const nameOf = useCallback(
    (pid: string) => latest.current.snap.roster[pid]?.name ?? 'Someone',
    [],
  );
  const finish = useCallback(
    async (c: VoiceCall) => {
      const state = readTranscript(c.conn.doc);
      if (state?.by !== session.pid || (!state.on && transcriptLines(c.conn.doc).length === 0)) {
        return;
      }
      const { saveTranscript } = await import('./transcriber');
      const saved = saveTranscript(c.conn, session.pid, nameOf);
      latest.current.say(
        saved
          ? 'The transcript is in Context, included in the next prompt.'
          : 'The transcript is off. Nothing was written down.',
      );
    },
    [session, nameOf],
  );

  const join = useCallback(() => {
    if (joining.current) return;
    joining.current = true;
    void (async () => {
      try {
        const [{ VoiceCall: Call }, { Transcriber: Writer }, { iceServers }] = await Promise.all([
          import('./call'),
          import('./transcriber'),
          import('./ice'),
        ]);
        const hostPid = () => latest.current.snap.settings?.hostPid ?? null;
        const c = new Call(conn, {
          pid: session.pid,
          hostPid,
          ice: iceServers,
          allowed: () => session.callAllowed(),
        });
        setCall(c);
        await c.start();
        if (c.getSnapshot().state !== 'on') return;
        writer.current = new Writer(c, {
          pid: session.pid,
          hostPid,
          onProblem: (text) => {
            latest.current.say(text);
          },
        });
      } catch {
        setCall(null);
        latest.current.say('The call could not start. Check your connection and try again.');
      } finally {
        joining.current = false;
      }
    })();
  }, [conn, session]);

  // the transcript's state lives in the session's document
  useEffect(() => {
    if (!call) return;
    return observeTranscript(call.conn.doc, () => {
      writer.current?.update();
      redraw((n) => n + 1);
    });
  }, [call]);

  // it ended: here, or because the host, the connection or another tab ended it
  const ended = callSnap?.ended ?? null;
  useEffect(() => {
    if (!call || !ended) return;
    writer.current?.stop();
    writer.current = null;
    const why = ENDED[ended];
    if (why) latest.current.say(why);
    void finish(call);
    setCall(null);
  }, [call, ended, finish]);

  const mustEnd =
    call !== null &&
    (!allowed || snap.closed !== null || !snap.sessions.some((s) => s.id === call.conn.id));
  useEffect(() => {
    if (mustEnd) call.end('closed');
  }, [mustEnd, call]);
  // leaving the page or the room
  useEffect(() => {
    if (!call) return;
    const bye = () => {
      call.end('left');
    };
    window.addEventListener('pagehide', bye);
    return () => {
      window.removeEventListener('pagehide', bye);
      bye();
    };
  }, [call]);

  const state = call ? readTranscript(call.conn.doc) : null;
  const hostPid = snap.settings?.hostPid ?? null;
  const live =
    state?.on === true &&
    state.by === hostPid &&
    callSnap?.people.some((p) => p.pid === hostPid) === true;
  return {
    call,
    snap: callSnap,
    here,
    join,
    leave: () => {
      call?.end('left');
    },
    transcript:
      call && live
        ? { on: true, engine: state.engine, lines: transcriptLines(call.conn.doc).length }
        : null,
    toggleTranscript: () => {
      if (!call) return;
      if (live) void finish(call);
      else {
        void import('./transcriber').then(({ startTranscript }) => {
          startTranscript(call.conn, session.pid);
        });
      }
    },
  };
}
