import { cors, personOf } from './_person.js';

/**
 * How two people in a voice call find each other. STUN is free and enough for most networks; the
 * relay (TURN) servers for the strict ones come from Metered's free plan when METERED_DOMAIN
 * (like "name.metered.live") and METERED_API_KEY are set in the Vercel project. The key stays here.
 */
const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }];
let kept: { at: number; servers: unknown[] } | null = null;

async function relays(now: number): Promise<unknown[]> {
  const domain = process.env.METERED_DOMAIN?.trim();
  const key = process.env.METERED_API_KEY?.trim();
  if (!key || !domain || !/^[a-z0-9-]+\.metered\.live$/u.test(domain)) return [];
  if (kept && now - kept.at < 600_000) return kept.servers;
  try {
    const res = await fetch(
      `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`,
      { signal: AbortSignal.timeout(4000) },
    );
    const servers = res.ok ? ((await res.json()) as unknown) : null;
    if (!Array.isArray(servers)) return [];
    kept = { at: now, servers: servers.slice(0, 6) };
    return kept.servers;
  } catch {
    return [];
  }
}

export async function GET(request: Request): Promise<Response> {
  const headers = { 'cache-control': 'no-store', ...cors(request) };
  const now = Date.now();
  if (!(await personOf(request, now))) {
    return Response.json({ iceServers: STUN }, { status: 401, headers });
  }
  return Response.json({ iceServers: [...STUN, ...(await relays(now))] }, { headers });
}

export const OPTIONS = (request: Request) =>
  new Response(null, {
    status: 204,
    headers: { ...cors(request), 'access-control-max-age': '86400' },
  });
