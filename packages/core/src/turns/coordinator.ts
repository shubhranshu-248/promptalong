import type * as Y from 'yjs';
import { timers } from '../timers';
import { tipOf } from '../history/history';
import { assembleRoom, draftPrompt } from '../context/assemble';
import type { Span } from '../provenance/spans';
import { MAIN_BRANCH, clearPrompt } from '../room/doc';
import {
  LOCK_FIELD,
  addTurn,
  sha256Hex,
  turnsMap,
  type TurnContextRecord,
  type TurnError,
  type TurnProvider,
} from './turns';

/**
 * One shared stream per room (ADR-003; ADR-002 P3 addendum).
 *
 * - Send lock: a `lock` entry {pid, session, turnId, beat} written by the sender, with a heartbeat
 *   every 2 s. Everyone else treats it as gone after 10 s without a heartbeat change (measured on
 *   their own clock, so clock skew does not matter) and marks the turn interrupted.
 * - Claim window: only when another page could call the model at the same instant (the host with two
 *   tabs open), the sender waits a moment after writing the lock and only calls the model if the
 *   lock is still theirs (Yjs resolves concurrent writes to the same key the same way everywhere).
 * - The answer streams into the turn's Y.Text in small batches: everyone renders the same text,
 *   and late joiners or reloads get the answer so far through normal sync.
 * - Stop: anyone writes `stopRequestedBy` on the turn; the sender's browser aborts the model call.
 */
export interface LockHolder {
  pid: string;
  session: string;
  name: string;
  turnId: string | null;
  beat: number;
}

export interface StreamChunkLike {
  text: string;
  done?: boolean;
  usage?: { input: number; output: number };
  /** the answer reached the model's length limit */
  cut?: boolean;
}

export interface SendRequest {
  promptText: string;
  /** author spans of promptText (Retry); a normal Send reads them from the draft */
  spans?: Span[];
  provider: TurnProvider;
  /** builds the exact body from the messages (shown by the panel, posted by Send) */
  buildBody: (messages: { role: 'user' | 'assistant' | 'system'; content: string }[]) => string;
  /** a token count this browser already has for a text (null = not counted yet) */
  tokens?: (text: string) => { tokens: number; exact: boolean } | null;
  stream: (body: string, signal: AbortSignal) => AsyncIterable<StreamChunkLike>;
  /** the model's window: older turns are shortened to fit, as the context panel shows */
  contextWindow?: number;
  /** answer this earlier turn's prompt again with another model, side by side */
  compareOf?: string;
  /** clear the shared prompt when the turn starts (normal Send) - false for Retry */
  clearPrompt: boolean;
  /** turns a thrown error into something safe to show to everyone */
  describeError: (error: unknown) => TurnError;
  /** the person who pressed Send, when this page answers for them (the host's page does) */
  onBehalf?: { pid: string; name: string };
  /** the id the turn gets (an ask knows its turn by it) */
  turnId?: string;
  /**
   * The provider refused the request as too long: the window to build it again for (null = show the
   * error). Called only while nothing has been answered yet.
   */
  refit?: (error: unknown) => number | null;
  /** how the model did, once per answer that ended or failed (numbers only) */
  ended?: (result: AnswerNumbers) => void;
}

export interface AnswerNumbers {
  ok: boolean;
  input: number;
  output: number;
  /** time to the first word (null = none came) */
  firstMs: number | null;
  totalMs: number;
}

export type SendResult =
  | { ok: true; turnId: string }
  | { ok: false; reason: 'busy' | 'lost' | 'empty' | 'not-allowed'; holder?: LockHolder };

export interface CoordinatorOptions {
  /** the room document when this document is one of its sessions (room context comes first) */
  room?: () => Y.Doc | null;
  pid: string;
  session: string;
  name: () => string;
  /** other pages that could call the model at the same moment */
  peers: () => number;
  /** true while synced with the room (staleness is only judged when online) */
  online: () => boolean;
  now?: () => number;
  claimMs?: number;
  beatMs?: number;
  staleMs?: number;
  flushMs?: number;
  checkMs?: number;
  newId?: () => string;
}

function lockMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap(LOCK_FIELD);
}

export function readLock(doc: Y.Doc): LockHolder | null {
  const v = lockMap(doc).get('current') as Record<string, unknown> | undefined;
  if (typeof v !== 'object') return null;
  if (typeof v.pid !== 'string' || typeof v.session !== 'string') return null;
  return {
    pid: v.pid.slice(0, 64),
    session: v.session.slice(0, 64),
    name: typeof v.name === 'string' ? v.name.slice(0, 24) : '',
    turnId: typeof v.turnId === 'string' ? v.turnId.slice(0, 64) : null,
    beat: typeof v.beat === 'number' ? v.beat : 0,
  };
}

const wait = (ms: number) =>
  new Promise<void>((r) => {
    timers.timeout(r, ms);
  });

export class StreamCoordinator {
  readonly doc: Y.Doc;
  private readonly o: Required<CoordinatorOptions>;
  private active: { turnId: string; ctrl: AbortController; reason: 'stop' | 'left' | null } | null =
    null;
  private beatTimer: (() => void) | null = null;
  private checkTimer: (() => void) | null = null;
  private lastBeat: { key: string; seenAt: number } | null = null;
  private destroyed = false;

  constructor(doc: Y.Doc, options: CoordinatorOptions) {
    this.doc = doc;
    this.o = {
      now: Date.now,
      claimMs: 150,
      beatMs: 2000,
      staleMs: 10_000,
      flushMs: 100,
      checkMs: 1000,
      newId: () => crypto.randomUUID(),
      room: () => null,
      ...options,
    };
    lockMap(doc).observe(this.onLock);
    this.onLock();
    this.checkTimer = timers.interval(() => {
      this.checkStale();
    }, this.o.checkMs);
  }

  private isDestroyed(): boolean {
    return this.destroyed;
  }

  /** Who holds Send right now (null = free). */
  holder(): LockHolder | null {
    return readLock(this.doc);
  }

  isSending(): boolean {
    return this.active !== null;
  }

  async send(req: SendRequest): Promise<SendResult> {
    if (this.destroyed || this.active) return { ok: false, reason: 'busy' };
    if (req.promptText.trim().length === 0) return { ok: false, reason: 'empty' };
    const held = readLock(this.doc);
    if (held && held.session !== this.o.session) return { ok: false, reason: 'busy', holder: held };

    const turnId = req.turnId ?? this.o.newId();
    const sender = req.onBehalf ?? { pid: this.o.pid, name: this.o.name() };
    const claim: LockHolder = {
      pid: sender.pid,
      session: this.o.session,
      name: sender.name,
      turnId: null,
      beat: 0,
    };
    lockMap(this.doc).set('current', claim);
    // Reserve now so a second click during the claim window is ignored.
    const ctrl = new AbortController();
    this.active = { turnId, ctrl, reason: null };

    if (this.o.peers() > 0 && this.o.claimMs > 0) await wait(this.o.claimMs);
    const after = readLock(this.doc);
    // (read through a method: the page may have closed during the wait)
    if (this.isDestroyed() || after?.session !== this.o.session) {
      this.active = null;
      return after ? { ok: false, reason: 'lost', holder: after } : { ok: false, reason: 'lost' };
    }

    // A normal Send freezes the prompt as it is now, not as it was at the click: letters a
    // co-writer typed during the claim window belong to this turn. Reading, adding the turn and
    // clearing run with no await in between, so nothing can arrive that is cleared but not sent.
    const fromDraft = req.clearPrompt ? draftPrompt(this.doc) : null;
    const sent = fromDraft?.text ? fromDraft : { text: req.promptText, spans: req.spans ?? [] };
    // The same function the context panel shows: room line, included context, history, prompt.
    const parent = tipOf(this.doc);
    const build = (contextWindow: number | undefined) =>
      assembleRoom(this.doc, {
        prompt: sent.text,
        room: this.o.room(),
        ...(contextWindow !== undefined ? { contextWindow } : {}),
        ...(req.compareOf ? { historyBefore: req.compareOf } : {}),
      });
    const assembled = build(req.contextWindow);
    const body = req.buildBody(assembled.messages);
    const context: TurnContextRecord[] = assembled.items.map((item) => {
      const counted = req.tokens?.(item.block) ?? null;
      return {
        itemId: item.itemId,
        title: item.title,
        ownerUid: item.ownerUid,
        ownerName: item.ownerName,
        kind: item.kind,
        bytes: item.bytes,
        tokens: counted?.tokens ?? Math.max(1, Math.round(item.block.length / 4)),
        exact: counted?.exact ?? false,
        hash: '',
      };
    });
    const started = this.o.now();
    let answer!: Y.Text;
    this.doc.transact(() => {
      answer = addTurn(this.doc, {
        id: turnId,
        branchId: MAIN_BRANCH,
        parentId: parent,
        createdAt: started,
        sentBy: sender.pid,
        senderName: sender.name,
        promptText: sent.text,
        spans: sent.spans,
        provider: req.provider,
        requestHash: '',
        context,
        systemLine: assembled.systemLine,
        ...(req.compareOf ? { compareOf: req.compareOf } : {}),
      });
      lockMap(this.doc).set('current', { ...claim, turnId, beat: 1 });
      if (req.clearPrompt) clearPrompt(this.doc);
    });
    // The model is called at once; the hashes for the record are worked out next to it.
    void this.record(turnId, body, context, assembled.items);
    this.beat();
    const turn = turnsMap(this.doc).get(turnId);
    const onTurn = () => {
      if (!turn || this.active?.turnId !== turnId) return;
      const stopBy = turn.get('stopRequestedBy');
      const status = turn.get('status');
      if ((typeof stopBy === 'string' || status !== 'streaming') && !ctrl.signal.aborted) {
        this.active.reason = 'stop';
        ctrl.abort();
      }
    };
    turn?.observe(onTurn);

    // Stream in the background; the caller gets the turn id at once.
    const rebuild = (window: number) => req.buildBody(build(window).messages);
    void this.run(turnId, answer, body, rebuild, req, ctrl, started).finally(() => {
      turn?.unobserve(onTurn);
    });
    return { ok: true, turnId };
  }

  /** Anyone in the room can ask the sender to stop. */
  requestStop(turnId: string): void {
    const turn = turnsMap(this.doc).get(turnId);
    if (turn?.get('status') !== 'streaming' || turn.has('stopRequestedBy')) return;
    turn.set('stopRequestedBy', this.o.pid);
  }

  /** Called when this page goes away: an answer in progress is kept and marked interrupted. */
  destroy(): void {
    if (this.destroyed) return;
    if (this.active) {
      this.active.reason = 'left';
      this.active.ctrl.abort();
      this.finish(this.active.turnId, {
        status: 'interrupted',
        interruptedReason: 'left',
      });
    }
    this.destroyed = true;
    lockMap(this.doc).unobserve(this.onLock);
    this.beatTimer?.();
    this.checkTimer?.();
  }

  /** Hashes of what was sent, for the turn's record (ADR-005). */
  private async record(
    turnId: string,
    body: string,
    context?: TurnContextRecord[],
    items: { text: string }[] = [],
  ): Promise<void> {
    const [requestHash, ...hashes] = await Promise.all([
      sha256Hex(body),
      ...items.map((item) => sha256Hex(item.text)),
    ]);
    if (this.isDestroyed()) return;
    this.doc.transact(() => {
      const added = turnsMap(this.doc).get(turnId);
      added?.set('requestHash', requestHash);
      if (context && context.length > 0) {
        added?.set(
          'context',
          context.map((c, i) => ({ ...c, hash: hashes[i] ?? '' })),
        );
      }
    });
  }

  private async run(
    turnId: string,
    answer: Y.Text,
    body: string,
    rebuild: (contextWindow: number) => string,
    req: SendRequest,
    ctrl: AbortController,
    started: number,
  ): Promise<void> {
    let buffer = '';
    let usage: StreamChunkLike['usage'];
    let cut = false;
    let firstAt: number | null = null;
    const startedAt = Date.now();
    const tell = (ok: boolean) => {
      req.ended?.({
        ok,
        input: usage?.input ?? 0,
        output: usage?.output ?? 0,
        firstMs: firstAt === null ? null : firstAt - startedAt,
        totalMs: Date.now() - startedAt,
      });
    };
    let flushedAt = Number.NEGATIVE_INFINITY;
    let cancelFlush: (() => void) | null = null;
    const flush = () => {
      cancelFlush?.();
      cancelFlush = null;
      if (buffer.length === 0 || this.destroyed) return;
      answer.insert(answer.length, buffer);
      buffer = '';
      flushedAt = Date.now();
    };
    // the first words show at once, the next ones quickly, a long answer in steadier steps
    const onText = () => {
      const now = Date.now();
      const pace = now - (firstAt ?? now) < 1500 ? this.o.flushMs / 2 : this.o.flushMs;
      const due = flushedAt + pace - now;
      if (due <= 0) flush();
      else cancelFlush ??= timers.timeout(flush, due);
    };
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          for await (const chunk of req.stream(body, ctrl.signal)) {
            if (ctrl.signal.aborted) break;
            if (chunk.text) {
              if (firstAt === null) {
                firstAt = Date.now();
                turnsMap(this.doc)
                  .get(turnId)
                  ?.set('firstMs', Math.max(0, this.o.now() - started));
              }
              buffer += chunk.text;
              onText();
            }
            if (chunk.usage) usage = chunk.usage;
            if (chunk.cut) cut = true;
            if (chunk.done) break;
          }
          break;
        } catch (error) {
          const window =
            firstAt === null && !ctrl.signal.aborted && !this.destroyed && attempt < 3
              ? (req.refit?.(error) ?? null)
              : null;
          if (window === null) throw error;
          body = rebuild(window);
          void this.record(turnId, body);
        }
      }
      if (ctrl.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      flush();
      this.finish(turnId, {
        status: 'done',
        durationMs: this.o.now() - started,
        ...(usage ? { usage } : {}),
        ...(cut ? { cut } : {}),
      });
      tell(true);
    } catch (error) {
      const reason = this.active?.reason;
      if (reason === 'left' || this.destroyed) {
        (cancelFlush as (() => void) | null)?.();
        return;
      } // destroy() already recorded it
      flush();
      const turn = turnsMap(this.doc).get(turnId);
      if (ctrl.signal.aborted || reason === 'stop') {
        const by = turn?.get('stopRequestedBy');
        if (turn?.get('status') === 'streaming') {
          this.finish(turnId, {
            status: 'stopped',
            stoppedBy: typeof by === 'string' ? by : this.o.pid,
            durationMs: this.o.now() - started,
          });
        } else {
          this.finish(turnId, {}); // someone else already closed it (e.g. interrupted)
        }
      } else {
        this.finish(turnId, {
          status: 'failed',
          error: req.describeError(error),
          durationMs: this.o.now() - started,
        });
        tell(false);
      }
    }
  }

  /** Writes the final fields and frees Send (only if the lock is still ours). */
  private finish(turnId: string, fields: Record<string, unknown>): void {
    if (this.active?.turnId === turnId) this.active = null;
    if (this.beatTimer) {
      this.beatTimer();
      this.beatTimer = null;
    }
    this.doc.transact(() => {
      const turn = turnsMap(this.doc).get(turnId);
      if (turn?.get('status') === 'streaming') {
        for (const [k, v] of Object.entries(fields)) turn.set(k, v);
      }
      const lock = readLock(this.doc);
      if (lock?.session === this.o.session) lockMap(this.doc).delete('current');
    });
  }

  private beat(): void {
    this.beatTimer?.();
    this.beatTimer = timers.interval(() => {
      const lock = readLock(this.doc);
      if (!this.active || lock?.session !== this.o.session) return;
      lockMap(this.doc).set('current', { ...lock, beat: lock.beat + 1 });
    }, this.o.beatMs);
  }

  private readonly onLock = () => {
    const lock = readLock(this.doc);
    const key = lock ? `${lock.session}:${lock.turnId ?? ''}:${String(lock.beat)}` : '';
    if (key !== this.lastBeat?.key) this.lastBeat = { key, seenAt: this.o.now() };
  };

  /** Call when the connection comes back: heartbeats missed while offline do not count. */
  resetStaleClock(): void {
    if (this.lastBeat) this.lastBeat.seenAt = this.o.now();
  }

  private checkStale(): void {
    if (this.destroyed || !this.o.online()) return;
    const lock = readLock(this.doc);
    const now = this.o.now();
    if (lock && lock.session !== this.o.session) {
      if (this.lastBeat && now - this.lastBeat.seenAt > this.o.staleMs) {
        this.doc.transact(() => {
          if (lock.turnId) {
            const turn = turnsMap(this.doc).get(lock.turnId);
            if (turn?.get('status') === 'streaming') {
              turn.set('status', 'interrupted');
              turn.set('interruptedReason', 'lost');
            }
          }
          const again = readLock(this.doc);
          if (again?.session === lock.session && again.beat === lock.beat) {
            lockMap(this.doc).delete('current');
          }
        });
      }
      return;
    }
    if (lock) return; // mine
    // No lock: a turn still "streaming" (its sender vanished before the lock arrived) is stale.
    turnsMap(this.doc).forEach((turn, id) => {
      if (turn.get('status') !== 'streaming' || this.active?.turnId === id) return;
      const createdAt = turn.get('createdAt');
      if (typeof createdAt === 'number' && now - createdAt > this.o.staleMs * 3) {
        turn.set('status', 'interrupted');
        turn.set('interruptedReason', 'lost');
      }
    });
  }
}
