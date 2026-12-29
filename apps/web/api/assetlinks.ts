/**
 * Served as /.well-known/assetlinks.json: tells Android that the PromptAlong app may open this
 * site's room links. ANDROID_CERT_SHA256 in the Vercel project holds the fingerprint (or several,
 * with commas) from Play Console, "App integrity". Without it the list is empty.
 */
export function GET(): Response {
  const prints = (process.env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/u.test(s));
  const body =
    prints.length === 0
      ? []
      : [
          {
            relation: ['delegate_permission/common.handle_all_urls'],
            target: {
              namespace: 'android_app',
              package_name: 'com.duscommitlabs.promptalong',
              sha256_cert_fingerprints: prints,
            },
          },
        ];
  return Response.json(body, { headers: { 'cache-control': 'public, max-age=300' } });
}
