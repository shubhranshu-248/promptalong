/**
 * Builds the site again after the admin published a legal page (ADR-015). Only an admin may: the
 * caller's own sign-in is checked by the database. DEPLOY_HOOK_URL (a Vercel deploy hook) is set in
 * the Vercel project; without it the answer is 501 and the panel says what to do.
 */
const say = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export async function rebuild(request: Request): Promise<Response> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  const token = /^Bearer (.{20,4000})$/u.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!url || !key || !token) return say(401, 'Sign in first.');
  const me = await fetch(`${url.replace(/\/$/u, '')}/rest/v1/rpc/admin_me`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: '{}',
  });
  const answer = me.ok ? ((await me.json()) as { ok?: unknown } | null) : null;
  if (answer?.ok !== true) return say(403, 'Only an admin can do this.');
  const hook = process.env.DEPLOY_HOOK_URL;
  if (!hook?.startsWith('https://api.vercel.com/')) return say(501, 'No deploy hook is set.');
  const res = await fetch(hook, { method: 'POST' });
  return res.ok ? say(202, 'The build has started.') : say(502, 'The build did not start.');
}

export const POST = rebuild;
