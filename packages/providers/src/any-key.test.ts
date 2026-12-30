import { describe, expect, it, vi } from 'vitest';
import {
  ByokProvider,
  CUSTOM_ENDPOINT,
  ENDPOINTS,
  cleanBaseUrl,
  endpointForKey,
  errorFromResponse,
  fetchModels,
  findEndpoint,
  keyIdFor,
  modelLimits,
  parseModels,
  readModelChoice,
  resolveEndpoint,
  retryWait,
  tooLong,
} from './index';

const typed = ENDPOINTS.find((e) => e.protocol === 'messages');
const sse = (events: unknown[]) =>
  new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
const collect = async (it: AsyncIterable<{ text: string; cut?: boolean; usage?: unknown }>) => {
  const out: { text: string; cut?: boolean; usage?: unknown }[] = [];
  for await (const c of it) out.push(c);
  return { text: out.map((c) => c.text).join(''), last: out.at(-1) };
};

describe('any provider', () => {
  it('recognises whose key was pasted', () => {
    expect(endpointForKey('gsk_abc')?.id).toBe('groq');
    expect(endpointForKey(' sk-or-v1-abc ')?.id).toBe('openrouter');
    expect(endpointForKey('sk-ant-api03-abc')).toBe(typed);
    expect(endpointForKey('AIzaSyabc')?.id).toBe('google');
    expect(endpointForKey('sk-proj-abc')?.id).toBe('openai');
    expect(endpointForKey('something-else')).toBeNull();
  });

  it('every provider has a https address on its own host', () => {
    expect(new Set(ENDPOINTS.map((e) => e.id)).size).toBe(ENDPOINTS.length);
    for (const e of ENDPOINTS) {
      expect(new URL(e.baseUrl).protocol).toBe('https:');
      expect(new URL(e.baseUrl).host).toBe(e.host);
      expect(e.baseUrl.endsWith('/')).toBe(false);
    }
  });

  it('cleans a custom address and refuses unsafe ones', () => {
    expect(cleanBaseUrl('llm.example.com/v1/chat/completions')).toBe('https://llm.example.com/v1');
    expect(cleanBaseUrl('http://localhost:1234/v1/')).toBe('http://localhost:1234/v1');
    expect(cleanBaseUrl('http://llm.example.com/v1')).toBeNull();
    expect(cleanBaseUrl('https://user:pw@example.com')).toBeNull();
    expect(cleanBaseUrl('https://example.com/v1?key=x')).toBeNull();
    expect(cleanBaseUrl('javascript:alert(1)')).toBeNull();
    expect(cleanBaseUrl('intranet')).toBeNull();
  });

  it('keeps the key of a custom server under its address', () => {
    const at = (baseUrl: string) => keyIdFor({ endpoint: CUSTOM_ENDPOINT, baseUrl });
    expect(at('https://a.example.com/v1')).not.toBe(at('https://b.example.com/v1'));
    expect(keyIdFor({ endpoint: 'groq' })).toBe('groq');
  });

  it('reads a custom choice from the room, and rejects one without a usable address', () => {
    const choice = readModelChoice({
      kind: 'byok',
      endpoint: CUSTOM_ENDPOINT,
      model: 'my-model',
      baseUrl: 'https://llm.example.com/v1',
      window: 200_000,
    });
    expect(choice.baseUrl).toBe('https://llm.example.com/v1');
    expect(modelLimits(choice).contextWindow).toBe(200_000);
    expect(resolveEndpoint(choice)?.via).toBe('relay');
    expect(
      readModelChoice({ kind: 'byok', endpoint: CUSTOM_ENDPOINT, model: 'x', baseUrl: 'ftp://x' })
        .kind,
    ).not.toBe('byok');
  });
});

describe('model lists', () => {
  it('reads the common shapes and leaves out what cannot chat', () => {
    const models = parseModels({
      data: [
        { id: 'big-chat', context_window: 131_072, max_completion_tokens: 32_768 },
        { id: 'free-chat', context_length: 8192, pricing: { prompt: '0', completion: '0' } },
        { id: 'text-embedding-3' },
        { id: 'whisper-large' },
        { id: 'old', active: false },
      ],
    });
    expect(models.map((m) => m.id)).toEqual(['free-chat', 'big-chat']);
    expect(models[1]).toMatchObject({ contextWindow: 131_072, maxOutput: 32_768 });
    expect(parseModels([{ id: 'a' }])).toHaveLength(1);
    expect(parseModels({ models: [{ name: 'models/gem', inputTokenLimit: 1000 }] })[0]?.id).toBe(
      'gem',
    );
    expect(parseModels(null)).toEqual([]);
  });

  it('asks the provider with the key in the header, never in the address', async () => {
    const groq = findEndpoint('groq');
    if (!groq) throw new Error('groq');
    const f = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ data: [{ id: 'm', context_window: 9000 }] })),
    );
    const list = await fetchModels(groq, 'gsk_secret', { fetch: f });
    expect(list[0]?.contextWindow).toBe(9000);
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe('https://api.groq.com/openai/v1/models');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer gsk_secret');
  });
});

describe('the messages format', () => {
  it('writes the system text, the required length and quick thinking, and reads the stream', async () => {
    const f = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        sse([
          {
            type: 'message_start',
            message: { usage: { input_tokens: 10, cache_read_input_tokens: 5 } },
          },
          { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hm' } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } },
          {
            type: 'message_delta',
            delta: { stop_reason: 'max_tokens' },
            usage: { output_tokens: 7 },
          },
          { type: 'message_stop' },
        ]),
      ),
    );
    const p = new ByokProvider({
      endpoint: typed?.id ?? '',
      getKey: () => Promise.resolve('sk-secret'),
      fetch: f,
    });
    const body = p.buildRequestBody({
      model: typed?.models[0]?.id ?? '',
      quick: true,
      messages: [
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'Hi' },
      ],
    });
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(parsed.system).toBe('Be brief');
    expect(parsed.messages).toEqual([{ role: 'user', content: 'Hi' }]);
    expect(parsed.max_tokens).toBeGreaterThan(0);
    expect(parsed.output_config).toEqual({ effort: 'low' });
    const { text, last } = await collect(p.stream(body, new AbortController().signal));
    expect(text).toBe('Hello');
    expect(last).toMatchObject({ cut: true, usage: { input: 15, output: 7 } });
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe(`${typed?.baseUrl ?? ''}/messages`);
    expect((init?.headers as Record<string, string>)['x-api-key']).toBe('sk-secret');
    expect(init?.body).toBe(body);
    expect(body).not.toContain('sk-secret');
  });
});

describe('providers that need the forwarder', () => {
  it('sends the address and the key as headers for the forwarder, with the site sign-in', async () => {
    const f = vi.fn<typeof fetch>(() =>
      Promise.resolve(sse([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'length' }] }])),
    );
    const p = new ByokProvider({
      endpoint: 'mistral',
      getKey: () => Promise.resolve('k-1234'),
      fetch: f,
      relay: { url: 'https://site.example/api/relay', token: () => Promise.resolve('jwt') },
    });
    const { text, last } = await collect(p.stream('{}', new AbortController().signal));
    expect(text).toBe('ok');
    expect(last?.cut).toBe(true);
    const [url, init] = f.mock.calls[0] ?? [];
    const headers = init?.headers as Record<string, string>;
    expect(url).toBe('https://site.example/api/relay');
    expect(headers.Authorization).toBe('Bearer jwt');
    expect(headers['x-relay-to']).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(JSON.parse(headers['x-relay-headers'] ?? '{}')).toMatchObject({
      Authorization: 'Bearer k-1234',
    });
  });

  it('says so when there is no forwarder', async () => {
    const p = new ByokProvider({ endpoint: 'mistral', getKey: () => Promise.resolve('k') });
    await expect(collect(p.stream('{}', new AbortController().signal))).rejects.toThrow(
      /live site/,
    );
  });
});

describe('limits and waiting', () => {
  it('waits when the provider says how long, and not for long waits', () => {
    const res = (status: number, after?: string) =>
      new Response(null, { status, headers: after ? { 'retry-after': after } : {} });
    expect(retryWait(res(429, '2'))).toBe(2000);
    expect(retryWait(res(429, '600'))).toBeNull();
    expect(retryWait(res(429))).toBeNull();
    expect(retryWait(res(503))).toBe(700);
    expect(retryWait(res(401, '1'))).toBeNull();
  });

  it('tries again after a short wait', async () => {
    const answers = [
      new Response('{}', { status: 429, headers: { 'retry-after': '0' } }),
      sse([{ choices: [{ delta: { content: 'hi' } }] }]),
    ];
    const f = vi.fn<typeof fetch>(() => Promise.resolve(answers.shift() ?? new Response()));
    const p = new ByokProvider({ endpoint: 'groq', getKey: () => Promise.resolve('k'), fetch: f });
    expect((await collect(p.stream('{}', new AbortController().signal))).text).toBe('hi');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('understands "too long" in the words providers use', async () => {
    expect(
      tooLong(
        413,
        'Request too large for model `x` on tokens per minute (TPM): Limit 8000, Requested 12000',
      ),
    ).toBe(8000);
    expect(
      tooLong(
        400,
        "This model's maximum context length is 128000 tokens. However, you sent 140000",
      ),
    ).toBe(128_000);
    expect(tooLong(400, 'prompt is too long: 210000 tokens > 200000 maximum')).toBe(200_000);
    expect(tooLong(429, 'Rate limit reached: Limit 8000, Used 7900. Try again in 3s')).toBeNull();
    expect(tooLong(400, 'Unknown model')).toBeNull();
    const e = await errorFromResponse(
      Response.json(
        { error: { message: 'maximum context length is 32768 tokens' } },
        { status: 400 },
      ),
    );
    expect(e).toMatchObject({ code: 'too-long', limit: 32_768 });
  });
});
