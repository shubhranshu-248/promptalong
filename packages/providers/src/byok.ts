import { quickFields, type Endpoint } from './catalog/index';
import { resolveEndpoint } from './endpoint';
import { ProviderError, errorFromResponse, isAbort, scrubSecrets } from './errors';
import { buildMessagesBody, parseMessagesEvent } from './messages-format';
import { keyHeaders, relayed, type Relay } from './relay';
import { sleep, sseData } from './streams';
import type { ChatRequest, ModelInfo, Provider, RoomModelChoice, StreamChunk } from './types';

/**
 * "Your own key": any hosted provider, called with the person's own key (ADR-003). The key is
 * fetched through `getKey` at send time and only ever goes into the key header of the request to
 * the endpoint's own host - straight from this browser, or through the site's forwarder for
 * providers that do not take calls from web pages. It is never part of the body.
 */
export interface ByokOptions extends Pick<RoomModelChoice, 'baseUrl' | 'protocol'> {
  endpoint: string;
  getKey: () => Promise<string | null>;
  fetch?: typeof fetch;
  relay?: Relay | undefined;
}

/** the longest this waits by itself when a provider says "too many requests, try again in ..." */
export const MAX_RETRY_WAIT_MS = 20_000;
const MAX_TRIES = 3;

/** How long to wait before trying again (null = do not: show the error). */
export function retryWait(res: Pick<Response, 'status' | 'headers'>): number | null {
  if (res.status !== 429 && res.status !== 503 && res.status !== 529) return null;
  const header = res.headers.get('retry-after');
  if (!header) return res.status === 429 ? null : 700;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return ms >= 0 && ms <= MAX_RETRY_WAIT_MS ? Math.max(250, ms) : null;
}

/** The wait a message names ("try again in 7.6s"): web pages cannot always read the header. */
export function waitFromMessage(message: string): number | null {
  const m = /(?:again|retry) in (?:(\d+)m)?([\d.]+) ?(ms|s)/iu.exec(message);
  if (!m) return null;
  const ms = Number(m[1] ?? 0) * 60_000 + Number(m[2]) * (m[3] === 'ms' ? 1 : 1000);
  return Number.isFinite(ms) && ms <= MAX_RETRY_WAIT_MS ? Math.max(250, ms) : null;
}

export class ByokProvider implements Provider {
  readonly kind = 'byok' as const;
  readonly endpoint: Endpoint;
  private readonly getKey: () => Promise<string | null>;
  private readonly fetchImpl: typeof fetch;
  private readonly relay: Relay | undefined;

  constructor(options: ByokOptions) {
    const endpoint = resolveEndpoint(options);
    if (!endpoint) throw new ProviderError('not-found', `unknown provider "${options.endpoint}"`);
    this.endpoint = endpoint;
    this.getKey = options.getKey;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.relay = options.relay;
  }

  async available() {
    const key = await this.getKey();
    return key !== null
      ? { ok: true as const }
      : { ok: false as const, reason: `No ${this.endpoint.label} key in this browser.` };
  }

  listModels(): Promise<ModelInfo[]> {
    return Promise.resolve([...this.endpoint.models]);
  }

  buildRequestBody(req: ChatRequest): string {
    const quick = req.quick ? quickFields(req.model, this.endpoint.protocol) : {};
    if (this.endpoint.protocol === 'messages') return buildMessagesBody(req, quick);
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
      stream: true,
      ...quick,
    };
    if (req.maxTokens !== undefined) body.max_tokens = req.maxTokens;
    if (req.temperature !== undefined) body.temperature = req.temperature;
    return JSON.stringify(body);
  }

  private async open(body: string, key: string, signal: AbortSignal): Promise<Response> {
    const path = this.endpoint.protocol === 'messages' ? 'messages' : 'chat/completions';
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      const request = await relayed(
        this.endpoint,
        `${this.endpoint.baseUrl}/${path}`,
        {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...keyHeaders(this.endpoint, key),
          ...this.endpoint.headers,
        },
        this.relay,
      );
      try {
        res = await this.fetchImpl(request.url, {
          method: 'POST',
          headers: request.headers,
          body,
          signal,
          // no cookies, no referrer details: the request carries the key and the body, nothing else
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
      } catch (error) {
        if (isAbort(error)) throw error;
        throw new ProviderError(
          'network',
          `Could not reach ${this.endpoint.label}. ${scrubSecrets(String(error), [key])}`,
        );
      }
      if (res.ok) return res;
      const error = await errorFromResponse(res, [key]);
      const wait =
        attempt < MAX_TRIES && error.code !== 'too-long'
          ? (retryWait(res) ?? (res.status === 429 ? waitFromMessage(error.message) : null))
          : null;
      if (wait === null) throw error;
      await sleep(wait, signal);
    }
  }

  async *stream(body: string, signal: AbortSignal): AsyncIterable<StreamChunk> {
    const key = await this.getKey();
    if (key === null) {
      throw new ProviderError('auth', `No ${this.endpoint.label} key in this browser.`);
    }
    const res = await this.open(body, key, signal);
    if (!res.body) throw new ProviderError('bad-response', 'The answer had no body.');

    const typed = this.endpoint.protocol === 'messages';
    let usage: StreamChunk['usage'];
    let cut = false;
    let input = 0;
    for await (const data of sseData(res.body, signal)) {
      if (data === '[DONE]') break;
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        continue; // keep-alive or a partial line from a proxy
      }
      if (typed) {
        const e = parseMessagesEvent(json);
        if (e.error) throw new ProviderError('other', e.error);
        if (e.input) input = e.input;
        if (e.output) usage = { input, output: e.output };
        if (e.cut) cut = true;
        if (e.text) yield { text: e.text };
        if (e.done) break;
        continue;
      }
      const parsed = parseChunk(json);
      if (parsed.error) throw new ProviderError('other', parsed.error);
      if (parsed.usage) usage = parsed.usage;
      if (parsed.cut) cut = true;
      if (parsed.text) yield { text: parsed.text };
    }
    yield { text: '', done: true, ...(usage ? { usage } : {}), ...(cut ? { cut } : {}) };
  }
}

interface ParsedChunk {
  text: string;
  usage?: { input: number; output: number };
  error?: string;
  cut?: boolean;
}

/** One OpenAI-style streaming chunk: choices[0].delta.content (+ usage on the last one). */
export function parseChunk(json: unknown): ParsedChunk {
  if (typeof json !== 'object' || json === null) return { text: '' };
  const v = json as Record<string, unknown>;
  if (v.error !== undefined && v.error !== null) {
    const e = v.error as Record<string, unknown> | string;
    return {
      text: '',
      error: typeof e === 'string' ? e : typeof e.message === 'string' ? e.message : 'error',
    };
  }
  const choices = Array.isArray(v.choices) ? (v.choices as Record<string, unknown>[]) : [];
  const delta = choices[0]?.delta as Record<string, unknown> | undefined;
  const text = typeof delta?.content === 'string' ? delta.content : '';
  const cut = choices[0]?.finish_reason === 'length' ? { cut: true } : {};
  // (some providers put the usage of the whole answer in their own field)
  const own = (v.x_groq as Record<string, unknown> | undefined)?.usage;
  const u = (v.usage ?? own) as Record<string, unknown> | undefined | null;
  if (u && typeof u.prompt_tokens === 'number' && typeof u.completion_tokens === 'number') {
    return { text, usage: { input: u.prompt_tokens, output: u.completion_tokens }, ...cut };
  }
  return { text, ...cut };
}
