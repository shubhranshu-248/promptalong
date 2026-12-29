import { cors, personOf } from './_person.js';

/**
 * The forwarder for model providers that do not take calls from web pages (ADR-014).
 *
 * The host's browser sends the request here with its own key; this passes it on and streams the
 * answer back as it arrives. It keeps nothing: no key, no prompt, no answer is stored or logged.
 * Only people signed in to the site may use it, only for calls to a model, and only to public
 * https addresses.
 */
const PATHS = /\/(?:chat\/completions|messages|models)$/u;
/** the only headers that go to the provider */
const HEADERS = /^(?:authorization|x-api-key|content-type|accept|x-title|[a-z]+-version)$/u;
const MAX_HEADERS = 4000;
const PER_MINUTE = 120;

const calls = new Map<string, { since: number; count: number }>();

const plain = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

/** Where a request may go: a model call at a public https address. */
export function targetOf(value: string | null): URL | null {
  if (!value || value.length > 600) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
  if (url.port !== '' || !PATHS.test(url.pathname)) return null;
  if (url.search !== '' && url.search !== '?limit=1000') return null;
  const host = url.hostname;
  // names only: no bare addresses (v4 in any spelling, v6), nothing internal
  if (host.startsWith('[') || /^[\d.]+$/u.test(host) || !host.includes('.')) return null;
  if (/(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|arpa)$/u.test(host)) return null;
  return url;
}

export function headersOf(value: string | null): Headers | null {
  if (!value || value.length > MAX_HEADERS) return null;
  try {
    const given = JSON.parse(value) as unknown;
    if (typeof given !== 'object' || given === null) return null;
    const out = new Headers();
    for (const [name, v] of Object.entries(given)) {
      if (typeof v === 'string' && HEADERS.test(name.toLowerCase())) out.set(name, v);
    }
    return out;
  } catch {
    return null;
  }
}

function tooMany(id: string, now: number): boolean {
  if (calls.size > 5000) calls.clear();
  const c = calls.get(id);
  if (!c || now - c.since > 60_000) {
    calls.set(id, { since: now, count: 1 });
    return false;
  }
  c.count += 1;
  return c.count > PER_MINUTE;
}

async function forward(request: Request): Promise<Response> {
  const extra = cors(request);
  const to = request.headers.get('x-relay-to');
  // the room page calls this once when it opens, so the first answer does not wait for a start
  if (request.method === 'GET' && to === null) {
    return new Response('ready', { headers: { 'cache-control': 'no-store', ...extra } });
  }
  const now = Date.now();
  const person = await personOf(request, now);
  if (!person) return plain(401, 'Open the site and try again: this needs a sign-in.', extra);
  if (tooMany(person, now)) {
    return plain(429, 'Too many requests in a minute.', { ...extra, 'retry-after': '20' });
  }
  const target = targetOf(to);
  const headers = headersOf(request.headers.get('x-relay-headers'));
  if (!target || !headers) return plain(400, 'This address cannot be used for a model.', extra);
  let res: Response;
  try {
    res = await fetch(target, {
      method: request.method,
      headers,
      // (a redirect could lead anywhere, with the key on it)
      redirect: 'manual',
      signal: request.signal,
      ...(request.method === 'POST' ? { body: await request.text() } : {}),
    });
  } catch {
    return plain(502, `Could not reach ${target.hostname}.`, extra);
  }
  if (res.status >= 300 && res.status < 400) {
    return plain(502, `${target.hostname} answered with a redirect.`, extra);
  }
  const back = new Headers({ 'cache-control': 'no-store', 'x-accel-buffering': 'no', ...extra });
  for (const name of ['content-type', 'retry-after']) {
    const v = res.headers.get(name);
    if (v) back.set(name, v);
  }
  return new Response(res.body, { status: res.status, headers: back });
}

export const GET = forward;
export const POST = forward;
export const OPTIONS = (request: Request) =>
  new Response(null, {
    status: 204,
    headers: { ...cors(request), 'access-control-max-age': '86400' },
  });
