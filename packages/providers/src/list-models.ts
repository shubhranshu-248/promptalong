import type { Endpoint } from './catalog/index';
import { ProviderError, errorFromResponse, scrubSecrets } from './errors';
import type { Relay } from './relay';
import { keyHeaders, relayed } from './relay';
import type { ModelInfo } from './types';

/** ids that are not chat models: they would only fail when someone presses Send */
const NOT_CHAT =
  /embed|whisper|tts|transcri|moderation|dall-e|image|imagen|veo|sora|audio|speech|realtime|rerank|guard|orpheus|ocr|lyria|robotics|computer-use|aqa|babbage|davinci/iu;

const num = (...values: unknown[]): number | undefined =>
  values.find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);

/** Reads a provider's model list, whatever the exact shape (data / models / a bare array). */
export function parseModels(json: unknown): ModelInfo[] {
  const v = json as Record<string, unknown> | unknown[] | null;
  const list: unknown[] = Array.isArray(v)
    ? v
    : Array.isArray(v?.data)
      ? v.data
      : Array.isArray(v?.models)
        ? v.models
        : [];
  const out = new Map<string, ModelInfo>();
  for (const raw of list.slice(0, 2000)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const m = raw as Record<string, unknown>;
    const rawId = typeof m.id === 'string' ? m.id : typeof m.name === 'string' ? m.name : '';
    const id = rawId.replace(/^models\//u, '');
    if (!id || id.length > 200 || NOT_CHAT.test(id)) continue;
    if (m.active === false) continue;
    const type = typeof m.type === 'string' ? m.type : '';
    if (type && !['model', 'chat', 'language', 'base'].includes(type)) continue;
    const top = m.top_provider as Record<string, unknown> | undefined;
    const pricing = m.pricing as Record<string, unknown> | undefined;
    const name = m.display_name ?? (m.id ? m.name : undefined);
    const maxOutput = num(m.max_completion_tokens, top?.max_completion_tokens, m.max_tokens);
    out.set(id, {
      id,
      label: typeof name === 'string' && name ? name.slice(0, 120) : id,
      contextWindow:
        num(
          m.context_window,
          m.context_length,
          m.max_context_length,
          m.max_input_tokens,
          m.inputTokenLimit,
          m.max_model_len,
        ) ?? 0,
      tokenizer: 'approx',
      ...(maxOutput ? { maxOutput } : {}),
      ...(pricing && Number(pricing.prompt) === 0 && Number(pricing.completion) === 0
        ? { free: true }
        : {}),
    });
  }
  return [...out.values()].sort(
    (a, b) => Number(b.free ?? false) - Number(a.free ?? false) || a.label.localeCompare(b.label),
  );
}

/** Asks a provider which models this key can use. Also the quickest way to check a key. */
export async function fetchModels(
  endpoint: Endpoint,
  key: string,
  options: { fetch?: typeof fetch; relay?: Relay | undefined; signal?: AbortSignal } = {},
): Promise<ModelInfo[]> {
  const page = endpoint.protocol === 'messages' ? '?limit=1000' : '';
  const request = await relayed(
    endpoint,
    `${endpoint.baseUrl}/models${page}`,
    { ...keyHeaders(endpoint, key), ...endpoint.headers },
    options.relay,
  );
  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(request.url, {
      headers: request.headers,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    throw new ProviderError(
      'network',
      `Could not reach ${endpoint.label}. ${scrubSecrets(String(error), [key])}`,
    );
  }
  if (!res.ok) throw await errorFromResponse(res, [key]);
  return parseModels(await res.json());
}
