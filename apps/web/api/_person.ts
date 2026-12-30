/** Shared by the site's functions (a file that starts with "_" is not a function itself). */
/** the Android app's own pages */
const APP_ORIGIN = 'https://localhost';
const SIGNED_IN_MS = 10 * 60_000;
const signedIn = new Map<string, number>();

export function cors(request: Request): Record<string, string> {
  if (request.headers.get('origin') !== APP_ORIGIN) return {};
  return {
    'access-control-allow-origin': APP_ORIGIN,
    'access-control-allow-headers': 'authorization, content-type, x-relay-to, x-relay-headers',
    'access-control-allow-methods': 'GET, POST',
    'access-control-expose-headers': 'retry-after',
    vary: 'origin',
  };
}

async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Buffer.from(digest).toString('base64');
}

/** The person's sign-in, checked with the site's own sign-in service (remembered 10 minutes). */
export async function personOf(request: Request, now: number): Promise<string | null> {
  const token = /^Bearer (.{20,4000})$/u.exec(request.headers.get('authorization') ?? '')?.[1];
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!token || !url || !key) return null;
  const id = await hash(token);
  if ((signedIn.get(id) ?? 0) > now) return id;
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  if (signedIn.size > 5000) signedIn.clear();
  signedIn.set(id, now + SIGNED_IN_MS);
  return id;
}
