import {
  addContextItem,
  addTranscriptLine,
  readTranscript,
  setTranscript,
  takeTranscript,
} from '@promptalong/core';
import { canTranscribe, transcribe } from '@promptalong/providers';
import { keyStore } from '../keys/key-store';
import type { SessionConn } from '../room/session-conn';
import type { VoiceCall } from './call';
import { createRecognizer, micIsExclusive, speechLang, type Recognizer } from './recognizer';

const CHECK_MS = 100;
const SPEECH = 0.012;
const PAUSE_MS = 900;
/** a free key allows about 20 requests a minute: short pieces wait for a longer pause */
const SHORT_MS = 6000;
const LONG_PAUSE_MS = 2200;
const PIECE_MAX_MS = 28_000;
const IDLE_RESTART_MS = 8000;

/** When a recording piece ends: at a pause, or before it gets too long. */
export function pieceEnds(ms: number, quietMs: number): boolean {
  if (ms >= PIECE_MAX_MS) return true;
  return quietMs >= (ms < SHORT_MS ? LONG_PAUSE_MS : PAUSE_MS);
}

/** One person's voice, cut into pieces at their pauses. Pieces with no speech are thrown away. */
class Pieces {
  private readonly context = new AudioContext();
  private readonly analyser = this.context.createAnalyser();
  private readonly timer: ReturnType<typeof setInterval>;
  private recorder: MediaRecorder | null = null;
  private startedAt = 0;
  private spokeAt = 0;

  constructor(
    readonly stream: MediaStream,
    private readonly onPiece: (audio: Blob, at: number) => void,
  ) {
    this.context.createMediaStreamSource(stream).connect(this.analyser);
    this.record();
    this.timer = setInterval(this.check, CHECK_MS);
  }

  stop(): void {
    clearInterval(this.timer);
    this.finish();
    void this.context.close();
  }

  private record(): void {
    const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const r = new MediaRecorder(this.stream, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: 32_000,
    });
    this.recorder = r;
    this.startedAt = Date.now();
    this.spokeAt = 0;
    r.start();
  }

  private finish(): void {
    const r = this.recorder;
    this.recorder = null;
    if (!r || r.state === 'inactive') return;
    const at = this.startedAt;
    if (this.spokeAt > 0) {
      r.ondataavailable = (e) => {
        if (e.data.size > 0) this.onPiece(e.data, at);
      };
    }
    r.stop();
  }

  private readonly check = (): void => {
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    const now = Date.now();
    const rms = Math.sqrt(data.reduce((a, x) => a + x * x, 0) / data.length);
    if (rms > SPEECH) this.spokeAt = now;
    const ms = now - this.startedAt;
    const over = this.spokeAt > 0 ? pieceEnds(ms, now - this.spokeAt) : ms > IDLE_RESTART_MS;
    if (over) {
      this.finish();
      this.record();
    }
  };
}

/** The provider that can write the call down with the host's key, if there is one here. */
export function hostEngine(conn: SessionConn): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const model = conn.getSnapshot().model;
  const first = model.kind === 'byok' ? model.endpoint : undefined;
  for (const id of [first, 'groq', 'openai']) {
    if (id && canTranscribe(id) && keyStore.has(id)) return id;
  }
  return null;
}

/**
 * Writes a call down while the host has the transcript on. With a key that can do it, the host's
 * page listens to everyone who did not opt out; otherwise each person's own browser writes down
 * its own person. Runs in every page that is in the call.
 */
export class Transcriber {
  private readonly pieces = new Map<string, Pieces>();
  private recognizer: Recognizer | null = null;
  private written = '';
  private stopped = false;

  constructor(
    private readonly call: VoiceCall,
    private readonly d: {
      pid: string;
      hostPid: () => string | null;
      onProblem: (text: string) => void;
    },
  ) {
    this.off = call.subscribe(this.update);
  }

  private readonly off: () => void;

  readonly update = (): void => {
    if (this.stopped) return;
    const { conn } = this.call;
    const snap = this.call.getSnapshot();
    const state = readTranscript(conn.doc);
    const on = snap.state === 'on' && state?.on === true && state.by === this.d.hostPid();
    const mine = on && state.engine === 'each' && !snap.skip && !snap.muted && !micIsExclusive();
    if (mine) this.listen();
    else this.silence();

    const engine =
      on && state.engine === 'host' && state.by === this.d.pid ? hostEngine(conn) : null;
    const wanted = new Map(
      engine ? snap.people.filter((p) => !p.skip && !p.muted).map((p) => [p.id, p.pid]) : [],
    );
    for (const [id, p] of this.pieces) {
      if (!wanted.has(id) || this.call.streamOf(id) !== p.stream) {
        p.stop();
        this.pieces.delete(id);
      }
    }
    for (const [id, pid] of wanted) {
      const stream = this.call.streamOf(id);
      if (!engine || !stream || this.pieces.has(id)) continue;
      this.pieces.set(
        id,
        new Pieces(stream, (audio, at) => {
          void this.write(engine, pid, audio, at);
        }),
      );
    }
  };

  stop(): void {
    this.stopped = true;
    this.off();
    this.silence();
    for (const p of this.pieces.values()) p.stop();
    this.pieces.clear();
  }

  private async write(engine: string, pid: string, audio: Blob, at: number): Promise<void> {
    try {
      const key = await keyStore.get(engine);
      if (!key) return;
      const text = await transcribe(engine, key, audio);
      addTranscriptLine(this.call.conn.doc, { pid, text, at });
    } catch (e) {
      this.d.onProblem(
        `A part of the call was not written down: ${e instanceof Error ? e.message : 'no answer'}`,
      );
    }
  }

  private listen(): void {
    if (this.recognizer) return;
    const r = createRecognizer();
    if (!r) return;
    this.recognizer = r;
    this.written = '';
    r.start({
      lang: speechLang(),
      onText: (done) => {
        const fresh = done.slice(this.written.length);
        if (!fresh.trim()) return;
        this.written = done;
        addTranscriptLine(this.call.conn.doc, { pid: this.d.pid, text: fresh, at: Date.now() });
      },
      onEnd: (problem) => {
        if (problem) this.d.onProblem(problem);
      },
    });
  }

  private silence(): void {
    this.recognizer?.stop();
    this.recognizer = null;
  }
}

export function startTranscript(conn: SessionConn, pid: string): void {
  setTranscript(conn.doc, {
    on: true,
    by: pid,
    at: Date.now(),
    engine: hostEngine(conn) ? 'host' : 'each',
  });
}

/** Switches it off and keeps what was said as a context item. False = nothing was said. */
export function saveTranscript(
  conn: SessionConn,
  pid: string,
  nameOf: (pid: string) => string,
): boolean {
  const state = readTranscript(conn.doc);
  const at = state?.at ?? Date.now();
  let text = '';
  conn.doc.transact(() => {
    if (state?.on) setTranscript(conn.doc, { ...state, on: false });
    text = takeTranscript(conn.doc, nameOf);
  });
  if (!text) return false;
  const when = new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return addContextItem(conn.doc, {
    id: crypto.randomUUID(),
    ownerUid: pid,
    kind: 'note',
    title: `Call, ${when}`,
    text,
    createdAt: Date.now(),
  }).ok;
}
