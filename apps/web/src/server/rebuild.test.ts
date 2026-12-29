// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../api/rebuild';

const HOOK = 'https://api.vercel.com/v1/integrations/deploy/x/y';
const ask = (token?: string) =>
  POST(
    new Request('https://site.example/api/rebuild', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  );

describe('building the site again', () => {
  const asked: string[] = [];
  let admin = true;
  beforeEach(() => {
    asked.length = 0;
    admin = true;
    vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      return Promise.resolve(Response.json({ ok: url === HOOK || admin }));
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('starts a build for an admin only', async () => {
    expect((await ask('an-admin-token-long-enough')).status).toBe(202);
    expect(asked.at(-1)).toBe(HOOK);
    admin = false;
    asked.length = 0;
    expect((await ask('someone-elses-token-long')).status).toBe(403);
    expect(asked).not.toContain(HOOK);
    expect((await ask()).status).toBe(401);
  });

  it('says so when no hook is set', async () => {
    vi.stubEnv('DEPLOY_HOOK_URL', '');
    expect((await ask('an-admin-token-long-enough')).status).toBe(501);
  });
});
