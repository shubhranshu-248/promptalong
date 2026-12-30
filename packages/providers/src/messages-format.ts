import type { ChatRequest, StreamChunk } from './types';

/**
 * The "messages" format (the other widely used request format next to chat completions): the system
 * text is its own field, an answer length is required, and the stream is a series of typed events.
 */
export const MESSAGES_MAX_TOKENS = 32_000;

export function buildMessagesBody(req: ChatRequest, extra: Record<string, unknown>): string {
  const system = req.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  return JSON.stringify({
    model: req.model,
    max_tokens: Math.min(req.maxTokens ?? MESSAGES_MAX_TOKENS, MESSAGES_MAX_TOKENS),
    ...(system ? { system } : {}),
    messages: req.messages.filter((m) => m.role !== 'system'),
    stream: true,
    // a long conversation repeats its beginning: the provider reads it from its cache, which is
    // faster and cheaper
    cache_control: { type: 'ephemeral' },
    ...extra,
  });
}

export interface MessagesEvent extends StreamChunk {
  error?: string;
  input?: number;
  output?: number;
}

/** One event of the stream. */
export function parseMessagesEvent(json: unknown): MessagesEvent {
  if (typeof json !== 'object' || json === null) return { text: '' };
  const v = json as Record<string, unknown>;
  const obj = (x: unknown) =>
    (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' ? x : 0);
  switch (v.type) {
    case 'message_start': {
      const u = obj(obj(v.message).usage);
      return {
        text: '',
        input: n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens),
      };
    }
    case 'content_block_delta': {
      const d = obj(v.delta);
      return { text: d.type === 'text_delta' && typeof d.text === 'string' ? d.text : '' };
    }
    case 'message_delta': {
      const reason = obj(v.delta).stop_reason;
      return {
        text: '',
        output: n(obj(v.usage).output_tokens),
        ...(reason === 'max_tokens' ? { cut: true } : {}),
        ...(reason === 'refusal' ? { error: 'The model declined to answer this prompt.' } : {}),
      };
    }
    case 'message_stop':
      return { text: '', done: true };
    case 'error': {
      const message = obj(v.error).message;
      return { text: '', error: typeof message === 'string' ? message : 'error' };
    }
    default:
      return { text: '' };
  }
}
