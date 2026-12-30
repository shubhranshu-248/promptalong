/**
 * The connection to one other person in a call. The page with the smaller id makes the offer.
 * Messages between the pages can get lost, so the offer is repeated until it is answered, and a
 * connection that breaks is made again, with a growing pause.
 */
export type Signal =
  | { k: 'offer' | 'answer'; n: number; sdp: string }
  | { k: 'ice'; n: number; c: RTCIceCandidateInit }
  | { k: 'again' };

const REPEAT_MS = 2500;
const LOST_AFTER_MS = 5000;

export type LinkState = 'connecting' | 'on' | 'lost';

export interface PeerDeps {
  /** this page makes the offers */
  offers: boolean;
  ice: () => Promise<RTCIceServer[]>;
  mic: MediaStream;
  send: (signal: Signal) => void;
  onStream: (stream: MediaStream) => void;
  onState: (state: LinkState) => void;
}

export class Peer {
  pc: RTCPeerConnection | null = null;
  private readonly d: PeerDeps;
  /** which connection this is: both sides count a new one up */
  private n = 0;
  private tries = 0;
  private closed = false;
  private repeat: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private waiting: RTCIceCandidateInit[] = [];

  constructor(deps: PeerDeps) {
    this.d = deps;
    if (deps.offers) void this.offer();
    else this.askAgainLater(REPEAT_MS * 2);
  }

  /** loudness of what arrives now, 0 to 1 */
  level(): number {
    const receiver = this.pc?.getReceivers()[0];
    const sources = receiver?.getSynchronizationSources() ?? [];
    return sources[0]?.audioLevel ?? 0;
  }

  async receive(s: Signal): Promise<void> {
    if (this.closed) return;
    try {
      switch (s.k) {
        case 'again':
          if (this.d.offers && this.pc?.connectionState !== 'connected') await this.offer();
          break;
        case 'offer':
          if (this.d.offers) break;
          if (s.n === this.n && this.pc?.localDescription) {
            this.sendLocal('answer');
          } else if (s.n !== this.n) {
            const pc = await this.open(s.n);
            if (!pc) break;
            await pc.setRemoteDescription({ type: 'offer', sdp: s.sdp });
            await this.addWaiting(pc);
            await pc.setLocalDescription(await pc.createAnswer());
            this.sendLocal('answer');
          }
          break;
        case 'answer':
          if (!this.d.offers || s.n !== this.n || this.pc?.signalingState !== 'have-local-offer') {
            break;
          }
          this.stopRepeating();
          await this.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp });
          await this.addWaiting(this.pc);
          break;
        case 'ice':
          if (s.n === this.n && this.pc?.remoteDescription) await this.pc.addIceCandidate(s.c);
          else if (s.n >= this.n && this.waiting.length < 60) this.waiting.push(s.c);
          break;
      }
    } catch {
      // a half-made connection: the offer is repeated or made again
      this.askAgainLater(LOST_AFTER_MS);
    }
  }

  close(): void {
    this.closed = true;
    this.stopRepeating();
    if (this.retry) clearTimeout(this.retry);
    this.drop();
  }

  private drop(): void {
    if (!this.pc) return;
    this.pc.onicecandidate = null;
    this.pc.ontrack = null;
    this.pc.onconnectionstatechange = null;
    this.pc.close();
    this.pc = null;
  }

  private async open(n: number): Promise<RTCPeerConnection | null> {
    this.drop();
    this.n = n;
    this.d.onState('connecting');
    const iceServers = await this.d.ice();
    // (closed, or another connection was started, while waiting)
    if (this.isOver(n)) return null;
    const pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
    this.pc = pc;
    for (const track of this.d.mic.getAudioTracks()) pc.addTrack(track, this.d.mic);
    pc.ontrack = (e) => {
      this.d.onStream(e.streams[0] ?? new MediaStream([e.track]));
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) this.d.send({ k: 'ice', n, c: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      switch (pc.connectionState) {
        case 'connected':
          this.tries = 0;
          this.stopRepeating();
          if (this.retry) clearTimeout(this.retry);
          this.retry = null;
          this.d.onState('on');
          void limitBitrate(pc);
          break;
        case 'disconnected':
          this.d.onState('lost');
          this.askAgainLater(LOST_AFTER_MS);
          break;
        case 'failed':
          this.d.onState('lost');
          this.askAgainLater(Math.min(20_000, 500 * 2 ** this.tries));
          this.tries += 1;
          break;
        default:
      }
    };
    return pc;
  }

  private isOver(n: number): boolean {
    return this.closed || this.n !== n;
  }

  private async offer(): Promise<void> {
    this.waiting = [];
    // (the clock, so a page that joins again does not start from a number already used)
    const pc = await this.open(Math.max(this.n + 1, Date.now()));
    if (!pc) return;
    await pc.setLocalDescription(await pc.createOffer());
    this.sendLocal('offer');
    this.stopRepeating();
    this.repeat = setInterval(() => {
      this.sendLocal('offer');
    }, REPEAT_MS);
  }

  private sendLocal(k: 'offer' | 'answer'): void {
    const sdp = this.pc?.localDescription?.sdp;
    if (sdp) this.d.send({ k, n: this.n, sdp });
  }

  private async addWaiting(pc: RTCPeerConnection): Promise<void> {
    const list = this.waiting;
    this.waiting = [];
    for (const c of list) await pc.addIceCandidate(c).catch(() => undefined);
  }

  private stopRepeating(): void {
    if (this.repeat) clearInterval(this.repeat);
    this.repeat = null;
  }

  private askAgainLater(ms: number): void {
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      if (this.closed || this.pc?.connectionState === 'connected') return;
      if (this.d.offers) void this.offer();
      else {
        this.d.send({ k: 'again' });
        this.askAgainLater(LOST_AFTER_MS);
      }
    }, ms);
  }
}

/** Speech needs little: 32 kbit/s sounds clear and spares phone data. */
async function limitBitrate(pc: RTCPeerConnection): Promise<void> {
  const sender = pc.getSenders()[0];
  if (!sender) return;
  try {
    const p = sender.getParameters();
    if (p.encodings.length === 0) return;
    for (const e of p.encodings) e.maxBitrate = 32_000;
    await sender.setParameters(p);
  } catch {
    // the browser's own choice is fine too
  }
}

export type Order = { k: 'mute' } | { k: 'remove' };

export function readSignal(text: string): Signal | Order | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown> | null;
    if (v?.k === 'mute') return { k: 'mute' };
    if (v?.k === 'remove') return { k: 'remove' };
    if (v?.k === 'again') return { k: 'again' };
    if (typeof v?.n !== 'number') return null;
    if ((v.k === 'offer' || v.k === 'answer') && typeof v.sdp === 'string') {
      return { k: v.k, n: v.n, sdp: v.sdp };
    }
    if (v.k === 'ice' && typeof v.c === 'object' && v.c !== null) {
      return { k: 'ice', n: v.n, c: v.c };
    }
    return null;
  } catch {
    return null;
  }
}
