import { findEndpoint } from './catalog/index';
import { ProviderError, errorFromResponse } from './errors';

/** the providers that write down speech for the same key, straight from the browser */
const MODELS: Record<string, string> = {
  groq: 'whisper-large-v3-turbo',
  openai: 'gpt-transcribe',
};

export const canTranscribe = (endpoint: string | undefined): boolean =>
  endpoint !== undefined && endpoint in MODELS;

/** One piece of speech as text ('' = nothing was said). The key goes to its own provider only. */
export async function transcribe(
  endpoint: string,
  key: string,
  audio: Blob,
  options: { hint?: string; signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<string> {
  const e = findEndpoint(endpoint);
  const model = MODELS[endpoint];
  if (!e || !model)
    throw new ProviderError('unavailable', 'This provider cannot write down speech.');
  const form = new FormData();
  const type = audio.type.split(';')[0] ?? '';
  form.set('file', audio, type === 'audio/mp4' ? 'speech.mp4' : 'speech.webm');
  form.set('model', model);
  form.set('response_format', 'json');
  if (options.hint) form.set('prompt', options.hint);
  const res = await (options.fetch ?? fetch)(`${e.baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!res.ok) throw await errorFromResponse(res, [key]);
  const { text } = (await res.json()) as { text?: unknown };
  return typeof text === 'string' ? text.trim() : '';
}
