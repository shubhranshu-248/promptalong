// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, OPTIONS, POST, headersOf, targetOf } from '../../api/relay';

const TOKEN = 'a-sign-in-token-that-is-long-enough';
const call = (headers: Record<string, string>, body = '{"model":"m"}') =>
  new Request('https://site.example/api/relay', { method: 'POST', headers, body });
const good = (token = TOKEN) => ({
  authorization: `Bearer ${token}`,
  'x-relay-to': 'https://api.mistral.ai/v1/chat/completions',
  'x-relay-headers': JSON.stringify({
    Authorization: 'Bearer model-key',
    'Content-Type': 'application/json',
    Cookie: 'x=1',
    Host: 'evil',
  }),
});

describe('the forwarder', () => {
  const upstream = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    vi.stubGlobal('fetch', upstream);
    upstream.mockReset();
    upstream.mockImplementation((input) => {
      const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input.url;
      if (url.startsWith('https://db.example')) return Promise.resolve(new Response('{}'));
      return Promise.resolve(
        new Response('data: {"ok":1}\n\n', {
          headers: { 'content-type': 'text/event-stream', 'set-cookie': 'track=1' },
        }),
      );
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('only goes to model calls at public https names', () => {
    expect(targetOf('https://api.mistral.ai/v1/chat/completions')).not.toBeNull();
    expect(targetOf('https://llm.example.com/v1/models')).not.toBeNull();
    for (const bad of [
      'http://api.mistral.ai/v1/chat/completions',
      'https://api.mistral.ai/v1/files',
      'https://169.254.169.254/latest/models',
      'https://127.1/v1/models',
      'https://[::1]/v1/models',
      'https://localhost/v1/models',
      'https://db.internal/v1/models',
      'https://example.com:8443/v1/models',
      'https://user:pw@example.com/v1/models',
      'https://example.com/v1/models?x=1',
      'not a url',
    ]) {
      expect(targetOf(bad), bad).toBeNull();
    }
  });

  it('passes on only the headers a provider needs', () => {
    const h = headersOf(good()['x-relay-headers']);
    expect(h?.get('authorization')).toBe('Bearer model-key');
    expect(h?.has('cookie')).toBe(false);
    expect(h?.has('host')).toBe(false);
    expect(headersOf('nope')).toBeNull();
  });

  it('forwards the exact body and streams the answer, without cookies', async () => {
    const res = await POST(call(good()));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('data: {"ok":1}\n\n');
    expect(res.headers.get('set-cookie')).toBeNull();
    const [, init] = upstream.mock.calls[1] ?? [];
    expect(init?.body).toBe('{"model":"m"}');
    expect(init?.redirect).toBe('manual');
  });

  it('refuses people who are not signed in, and never contacts the provider', async () => {
    upstream.mockResolvedValue(new Response('{}', { status: 401 }));
    const res = await POST(call(good('another-token-that-is-long-enough')));
    expect(res.status).toBe(401);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect((await POST(call({}))).status).toBe(401);
  });

  it('answers the warm-up call, and lets only the Android app call from elsewhere', async () => {
    expect((await GET(new Request('https://site.example/api/relay'))).status).toBe(200);
    const from = (origin: string) =>
      OPTIONS(
        new Request('https://site.example/api/relay', { method: 'OPTIONS', headers: { origin } }),
      );
    expect(from('https://localhost').headers.get('access-control-allow-origin')).toBe(
      'https://localhost',
    );
    expect(from('https://evil.example').headers.get('access-control-allow-origin')).toBeNull();
  });
});
