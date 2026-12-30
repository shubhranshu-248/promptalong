import {
  ASK_MAX_AGE_MS,
  asksMap,
  dropAsk,
  historyEntries,
  memoryJob,
  openAsks,
  readAsk,
  readMemory,
  refuseAsk,
  sessionHistorySpace,
  turnsMap,
  writeAsk,
  writeMemory,
  type Ask,
  type AskRefusal,
  type SendPolicy,
} from '@promptalong/core';
import { modelLimits, type Provider } from '@promptalong/providers';
import type * as Y from 'yjs';
import { providerFor } from '../models/providers';
import { canCall } from '../models/readiness';
import { buildBody, sendPrompt, type Retry } from './send';
import type { SessionConn } from './session-conn';

export type AskOutcome =
  { ok: true; turnId: string } | { ok: false; reason: AskRefusal | 'no-answer'; holder?: string };

/** how long a person waits for the host's page to take their Send */
export const ASK_WAIT_MS = 8000;
/** clocks differ: an ask this much older than the host's clock says is one from an earlier visit */
const CLOCK_SLACK_MS = 90_000;

export interface HostDeskDeps {
  pid: string;
  isHost: () => boolean;
  sendPolicy: () => SendPolicy;
  removed: () => string[];
  roomDoc: Y.Doc;
  now?: () => number;
  /** the model to call instead of the session's (tests) */
  provider?: Provider;
}

/**
 * One key for the room: the host's. This is the host's side (take each person's ask, call the model
 * with the host's key, answer in their name) and everyone else's (write an ask, wait until it is
 * taken) for one session. The key never leaves the host's browser.
 */
export class HostDesk {
  private readonly conn: SessionConn;
  private readonly deps: HostDeskDeps;
  private readonly taking = new Set<string>();
  private stopped = false;
  private writing: AbortController | null = null;
  private memoryFailures = 0;

  constructor(conn: SessionConn, deps: HostDeskDeps) {
    this.conn = conn;
    this.deps = deps;
    asksMap(conn.doc).observe(this.onAsks);
  }

  stop(): void {
    this.stopped = true;
    this.writing?.abort();
    asksMap(this.conn.doc).unobserve(this.onAsks);
  }

  /** Also called when this page becomes the host's. */
  readonly onAsks = (): void => {
    if (this.stopped || !this.deps.isHost()) return;
    for (const ask of openAsks(this.conn.doc)) {
      if (this.taking.has(ask.id)) continue;
      this.taking.add(ask.id);
      // (not inside the change that brought the ask)
      queueMicrotask(() => {
        void this.take(ask);
      });
    }
  };

  private async take(ask: Ask): Promise<void> {
    const { conn, deps } = this;
    const doc = conn.doc;
    const now = (deps.now ?? Date.now)();
    if (now - ask.at > ASK_MAX_AGE_MS + CLOCK_SLACK_MS) {
      dropAsk(doc, ask.id);
      return;
    }
    if (deps.removed().includes(ask.by)) {
      dropAsk(doc, ask.id);
      return;
    }
    if (deps.sendPolicy() === 'host' && ask.by !== deps.pid) {
      refuseAsk(doc, ask, 'not-allowed');
      return;
    }
    const choice = conn.getSnapshot().model;
    if (!deps.provider && !(await canCall(choice))) {
      if (!this.stopped) refuseAsk(doc, ask, 'no-model');
      return;
    }
    if (this.isStopped() || !readAsk(doc, ask.id)) return;
    this.writing?.abort();
    const retry: Retry | undefined =
      ask.kind === 'again' ? { text: ask.text ?? '', spans: ask.spans ?? [] } : undefined;
    const res = await sendPrompt(conn, retry, undefined, deps.provider, {
      onBehalf: { pid: ask.by, name: ask.name },
      turnId: ask.id,
    });
    if (this.isStopped()) return;
    if (res.ok) dropAsk(doc, ask.id);
    else if (res.reason === 'lost') {
      // another tab of the host's took it, or someone was first
      if (!turnsMap(doc).has(ask.id)) refuseAsk(doc, ask, 'busy', res.holder?.name);
    } else {
      refuseAsk(doc, ask, res.reason, res.holder?.name);
    }
  }

  /** Everyone but the host: asks the host's page to send, and waits until it has. */
  ask(name: string, retry?: Retry, waitMs = ASK_WAIT_MS): Promise<AskOutcome> {
    const doc = this.conn.doc;
    const id = crypto.randomUUID();
    return new Promise((resolve) => {
      const done = (outcome: AskOutcome) => {
        clearTimeout(timer);
        asksMap(doc).unobserve(check);
        turnsMap(doc).unobserve(check);
        if (!outcome.ok) dropAsk(doc, id);
        resolve(outcome);
      };
      const check = () => {
        if (turnsMap(doc).has(id)) {
          done({ ok: true, turnId: id });
          return;
        }
        const ask = readAsk(doc, id);
        if (ask?.refused) {
          done({
            ok: false,
            reason: ask.refused,
            ...(ask.holder ? { holder: ask.holder } : {}),
          });
        }
      };
      const timer = setTimeout(() => {
        done({ ok: false, reason: 'no-answer' });
      }, waitMs);
      asksMap(doc).observe(check);
      turnsMap(doc).observe(check);
      writeAsk(doc, {
        id,
        kind: retry ? 'again' : 'prompt',
        by: this.deps.pid,
        name,
        at: (this.deps.now ?? Date.now)(),
        ...(retry ? { text: retry.text, spans: retry.spans } : {}),
      });
    });
  }

  /**
   * After an answer: when the conversation is outgrowing the model, bring the notes on its older
   * turns up to date (see memory.ts in the core package). It runs next to the conversation and
   * nobody waits for it; if it fails, older turns are shortened as before.
   */
  async remember(): Promise<void> {
    if (this.stopped || this.writing || this.memoryFailures >= 3 || !this.deps.isHost()) return;
    const { conn, deps } = this;
    const choice = conn.getSnapshot().model;
    // the in-browser model does one thing at a time: it stays free for answers
    if (choice.kind === 'webllm' || (choice.kind === 'mock' && !deps.provider)) return;
    if (!deps.provider && !(await canCall(choice))) return;
    const space = sessionHistorySpace(conn.doc, deps.roomDoc, modelLimits(choice).contextWindow);
    const job = memoryJob(historyEntries(conn.doc), readMemory(conn.doc), space);
    if (!job || this.isBusy()) return;
    const ctrl = new AbortController();
    this.writing = ctrl;
    let text = '';
    try {
      const provider = deps.provider ?? providerFor(choice);
      for await (const chunk of provider.stream(buildBody(choice, job.messages), ctrl.signal)) {
        text += chunk.text;
        if (chunk.done) break;
      }
      if (ctrl.signal.aborted || this.isStopped()) return;
      if (text.trim().length === 0) throw new Error('empty');
      writeMemory(conn.doc, {
        text,
        upTo: job.upTo,
        turns: job.turns,
        at: (deps.now ?? Date.now)(),
      });
      this.memoryFailures = 0;
    } catch {
      if (!ctrl.signal.aborted) this.memoryFailures += 1;
    } finally {
      if (this.writing === ctrl) this.writing = null;
    }
    // a very long conversation is written up in several steps
    if (!ctrl.signal.aborted && !this.isStopped() && text) void this.remember();
  }

  private isBusy(): boolean {
    return this.stopped || this.writing !== null || this.conn.stream.isSending();
  }

  private isStopped(): boolean {
    return this.stopped;
  }
}
