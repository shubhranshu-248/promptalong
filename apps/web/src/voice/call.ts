import type { SessionConn } from '../room/session-conn';
import { CALL_MAX, inCall, pageOwner, type VoiceState } from './people';
import { Peer, readSignal, type LinkState } from './peer';

const LEVEL_MS = 120;
/** quieter than this is silence */
const SPEAKING = 0.015;
const HOLD_MS = 350;

export interface CallPerson extends VoiceState {
  me: boolean;
  speaking: boolean;
  link: LinkState;
}

export type CallEnd = 'left' | 'removed' | 'full' | 'no-mic' | 'no-device' | 'off' | 'closed';

export interface CallSnapshot {
  state: 'joining' | 'on' | 'ended';
  ended: CallEnd | null;
  people: CallPerson[];
  muted: boolean;
  skip: boolean;
  /** hold to talk */
  hold: boolean;
}

export interface CallDeps {
  pid: string;
  hostPid: () => string | null;
  ice: () => Promise<RTCIceServer[]>;
  /** asks the server whether calls are switched on, and counts this one */
  allowed: () => Promise<boolean>;
}

/**
 * A voice call of up to five people in one session (ADR-016). Voice goes straight from browser to
 * browser, encrypted; the session's private channel only carries what they need to find each
 * other. Nothing is recorded.
 */
export class VoiceCall {
  readonly conn: SessionConn;
  private readonly d: CallDeps;
  private mic: MediaStream | null = null;
  private readonly peers = new Map<string, Peer>();
  private readonly links = new Map<string, LinkState>();
  private readonly audio = new Map<string, HTMLAudioElement>();
  private readonly heard = new Map<string, number>();
  private readonly gone = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levels: ReturnType<typeof setInterval> | null = null;
  private wake: WakeLockSentinel | null = null;
  private since = 0;
  private offSignal: (() => void) | null = null;
  private servers: Promise<RTCIceServer[]> | null = null;
  private snap: CallSnapshot = {
    state: 'joining',
    ended: null,
    people: [],
    muted: false,
    skip: false,
    hold: false,
  };

  constructor(conn: SessionConn, deps: CallDeps) {
    this.conn = conn;
    this.d = deps;
  }

  getSnapshot = (): CallSnapshot => this.snap;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** the voice of one person in the call (this browser's own microphone included) */
  streamOf(id: string): MediaStream | null {
    if (id === this.conn.sync.id) return this.mic;
    const s = this.audio.get(id)?.srcObject;
    return s instanceof MediaStream ? s : null;
  }

  async start(): Promise<void> {
    if (inCall(this.conn).length >= CALL_MAX) {
      this.end('full');
      return;
    }
    // asked for together: the permission question is the slow part
    this.servers = this.d.ice();
    const allowed = this.d.allowed();
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      this.end(name === 'NotFoundError' ? 'no-device' : 'no-mic');
      return;
    }
    if (!(await allowed)) {
      this.end('off');
      return;
    }
    if (this.isOver()) {
      this.release();
      return;
    }
    // unplugged, or taken by a phone call
    for (const t of this.mic.getAudioTracks()) {
      t.onended = () => {
        this.end('no-device');
      };
    }
    this.listen(this.mic);
    this.since = Date.now();
    this.offSignal = this.conn.sync.onSignal(this.onSignal);
    this.conn.awareness.on('change', this.onPeople);
    this.publish({ state: 'on' });
    this.levels = setInterval(this.onLevel, LEVEL_MS);
    document.addEventListener('visibilitychange', this.keepAwake);
    this.keepAwake();
    this.onPeople();
  }

  setMuted(muted: boolean): void {
    for (const t of this.mic?.getAudioTracks() ?? []) t.enabled = !muted;
    this.publish({ muted });
  }

  setSkip(skip: boolean): void {
    this.publish({ skip });
  }

  setHold(hold: boolean): void {
    this.setMuted(hold);
    this.publish({ hold });
  }

  /** The host mutes someone or takes them out of the call. */
  tell(id: string, what: 'mute' | 'remove'): void {
    this.conn.sync.signal(id, JSON.stringify({ k: what }));
  }

  end(why: CallEnd): void {
    if (this.snap.state === 'ended') return;
    this.offSignal?.();
    this.conn.awareness.off('change', this.onPeople);
    document.removeEventListener('visibilitychange', this.keepAwake);
    if (this.levels) clearInterval(this.levels);
    for (const t of this.gone.values()) clearTimeout(t);
    for (const id of [...this.peers.keys()]) this.drop(id);
    this.release();
    void this.context?.close().catch(() => undefined);
    void this.wake?.release().catch(() => undefined);
    if (this.since > 0) this.conn.setVoice(null);
    this.set({ state: 'ended', ended: why, people: [] });
  }

  private isOver(): boolean {
    return this.snap.state === 'ended';
  }

  private release(): void {
    for (const t of this.mic?.getTracks() ?? []) {
      t.onended = null;
      t.stop();
    }
  }

  private set(patch: Partial<CallSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  private publish(patch: Partial<CallSnapshot>): void {
    this.set(patch);
    if (this.since === 0 || this.isOver()) return;
    this.conn.setVoice({
      id: this.conn.sync.id,
      pid: this.d.pid,
      since: this.since,
      muted: this.snap.muted,
      skip: this.snap.skip,
    });
    this.show();
  }

  private readonly onPeople = (): void => {
    if (this.isOver()) return;
    const me = this.conn.sync.id;
    const all = inCall(this.conn);
    // two people took the last place at the same moment: the later one gives way
    if (all.findIndex((v) => v.id === me) >= CALL_MAX) {
      this.end('full');
      return;
    }
    const here = new Set(all.slice(0, CALL_MAX).map((v) => v.id));
    for (const v of all.slice(0, CALL_MAX)) {
      if (v.id === me) continue;
      const leaving = this.gone.get(v.id);
      if (leaving) {
        clearTimeout(leaving);
        this.gone.delete(v.id);
      }
      if (!this.peers.has(v.id)) this.add(v.id);
    }
    for (const id of this.peers.keys()) {
      if (here.has(id) || this.gone.has(id)) continue;
      // a short gap in the connection is not a goodbye
      this.gone.set(
        id,
        setTimeout(() => {
          this.gone.delete(id);
          this.drop(id);
          this.show();
        }, 3000),
      );
    }
    this.show();
  };

  private add(id: string): void {
    const mic = this.mic;
    if (!mic) return;
    this.links.set(id, 'connecting');
    this.peers.set(
      id,
      new Peer({
        offers: this.conn.sync.id < id,
        ice: () => (this.servers ??= this.d.ice()),
        mic,
        send: (s) => {
          this.conn.sync.signal(id, JSON.stringify(s));
        },
        onStream: (stream) => {
          this.play(id, stream);
        },
        onState: (state) => {
          this.links.set(id, state);
          this.show();
        },
      }),
    );
  }

  private drop(id: string): void {
    this.peers.get(id)?.close();
    this.peers.delete(id);
    this.links.delete(id);
    const el = this.audio.get(id);
    if (el) {
      el.srcObject = null;
      el.remove();
      this.audio.delete(id);
    }
  }

  private play(id: string, stream: MediaStream): void {
    let el = this.audio.get(id);
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.dataset.voice = id;
      document.body.append(el);
      this.audio.set(id, el);
    }
    el.srcObject = stream;
    void el.play().catch(() => undefined);
  }

  private readonly onSignal = (from: string, text: string): void => {
    const s = readSignal(text);
    if (!s) return;
    if (s.k === 'mute' || s.k === 'remove') {
      // only from the room's host
      const pid = pageOwner(this.conn, from);
      if (pid === null || pid !== this.d.hostPid()) return;
      if (s.k === 'mute') this.setMuted(true);
      else this.end('removed');
      return;
    }
    if (!this.peers.has(from) && s.k !== 'again') {
      // the offer can arrive a moment before the news that this person joined
      if (this.conn.sync.id < from || this.peers.size >= CALL_MAX - 1) return;
      this.add(from);
    }
    void this.peers.get(from)?.receive(s);
  };

  private listen(mic: MediaStream): void {
    try {
      this.context = new AudioContext();
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 512;
      this.context.createMediaStreamSource(mic).connect(this.analyser);
    } catch {
      // no speaking ring for oneself then
    }
  }

  private readonly onLevel = (): void => {
    const now = Date.now();
    if (this.analyser && !this.snap.muted) {
      const data = new Float32Array(this.analyser.fftSize);
      this.analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((a, x) => a + x * x, 0) / data.length);
      if (rms > SPEAKING) this.heard.set(this.conn.sync.id, now);
    }
    for (const [id, p] of this.peers) if (p.level() > SPEAKING) this.heard.set(id, now);
    const changed = this.snap.people.some(
      (p) => p.speaking !== (!p.muted && now - (this.heard.get(p.id) ?? 0) < HOLD_MS),
    );
    if (changed) this.show();
  };

  private show(): void {
    if (this.isOver()) return;
    const now = Date.now();
    this.set({
      people: inCall(this.conn)
        .slice(0, CALL_MAX)
        .map((v) => ({
          ...v,
          me: v.id === this.conn.sync.id,
          speaking: !v.muted && now - (this.heard.get(v.id) ?? 0) < HOLD_MS,
          link: v.id === this.conn.sync.id ? 'on' : (this.links.get(v.id) ?? 'connecting'),
        })),
    });
  }

  /** A phone's screen stays on during a call (a sleeping phone stops the microphone). */
  private readonly keepAwake = (): void => {
    if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    void navigator.wakeLock.request('screen').then(
      (lock) => {
        if (this.isOver()) void lock.release();
        else this.wake = lock;
      },
      () => undefined,
    );
  };
}
