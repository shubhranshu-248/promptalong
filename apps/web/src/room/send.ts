import {
  promptText,
  type AssembledMessage,
  type SendResult,
  type Span,
  type TurnError,
} from '@promptalong/core';
import {
  ProviderError,
  modelLabel,
  modelLimits,
  resolveEndpoint,
  scrubSecrets,
  type Provider,
  type RoomModelChoice,
} from '@promptalong/providers';
import { providerFor } from '../models/providers';
import type { SessionConn } from './session-conn';

/** A thrown error, made safe to show to everyone in the room (no key, no header). */
export function describeError(error: unknown): TurnError {
  if (error instanceof ProviderError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.status !== undefined ? { status: error.status } : {}),
    };
  }
  const text = error instanceof Error ? error.message : String(error);
  return {
    code: 'other',
    message: scrubSecrets(text).slice(0, 300) || 'The model did not answer.',
  };
}

/**
 * The exact request body for the room's model. The context panel shows this string and Send posts
 * this string (ADR-005): both call this one function.
 */
export function buildBody(choice: RoomModelChoice, messages: AssembledMessage[]): string {
  // one of the two formats must say how long an answer may get
  const maxTokens =
    choice.kind === 'byok' && resolveEndpoint(choice)?.protocol === 'messages'
      ? choice.maxOutput
      : undefined;
  return providerFor(choice).buildRequestBody({
    model: choice.model,
    messages,
    quick: choice.quick !== false,
    ...(maxTokens ? { maxTokens } : {}),
  });
}

export interface Retry {
  text: string;
  spans: Span[];
}

export interface SendExtra {
  /** another model than the session's (a comparison), and the turn it compares with */
  choice?: RoomModelChoice;
  compareOf?: string;
  /** the person who pressed Send, when the host's page answers for them */
  onBehalf?: { pid: string; name: string };
  turnId?: string;
}

/** the smallest window a request is shrunk to when a provider keeps saying "too long" */
const MIN_WINDOW = 2048;

/**
 * Sends the room's shared prompt (or, for Retry, an earlier turn's prompt with its authors) with
 * the room's model. Only this browser calls the model; the answer reaches everyone through the
 * room document. (In a room this runs in the host's browser: see host-desk.ts.)
 */
export function sendPrompt(
  session: SessionConn,
  retry?: Retry,
  tokens?: (text: string) => { tokens: number; exact: boolean } | null,
  /** the model to call instead of the room's one (tests use a fast scripted model) */
  override?: Provider,
  extra?: SendExtra,
): Promise<SendResult> {
  const snap = session.getSnapshot();
  const choice = extra?.choice ?? snap.model;
  const provider = override ?? providerFor(choice);
  const text = retry?.text ?? promptText(session.doc).trim();
  let window = modelLimits(choice).contextWindow;
  const sent = session.stream.send({
    promptText: text,
    ...(retry ? { spans: retry.spans } : {}),
    provider: {
      kind: choice.kind,
      model: choice.model,
      label: modelLabel(choice),
      ...(choice.endpoint ? { endpoint: choice.endpoint } : {}),
    },
    buildBody: (messages) => buildBody(choice, messages),
    contextWindow: window,
    ...(extra?.compareOf ? { compareOf: extra.compareOf } : {}),
    ...(extra?.onBehalf ? { onBehalf: extra.onBehalf } : {}),
    ...(extra?.turnId ? { turnId: extra.turnId } : {}),
    ...(tokens ? { tokens } : {}),
    stream: (body, signal) => provider.stream(body, signal),
    clearPrompt: retry === undefined,
    describeError,
    ended: (numbers) => {
      if (choice.kind !== 'mock') session.noteAnswer(choice, numbers);
    },
    // The provider takes less than expected (a free plan, a smaller window): build the request
    // again to fit, and remember the size so the next one fits from the start.
    refit: (error) => {
      if (!(error instanceof ProviderError) || error.code !== 'too-long') return null;
      const named = error.limit && error.limit < window ? error.limit : Math.floor(window / 2);
      if (named < MIN_WINDOW) return null;
      window = named;
      session.learnWindow(choice, named);
      return named;
    },
  });
  // the home page's live numbers count Sends (no content)
  void sent.then((res) => {
    if (res.ok) session.noteSent();
  });
  return sent;
}
