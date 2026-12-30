// Copies the finished web build (apps/web/dist) into the app: apps/android/www.
// The app has no server that sends security headers, so the site's content policy goes into the
// page itself, with the site's own address added (the app's pages live at https://localhost).
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, '../../web/dist');
const www = join(here, '../www');
const site = (process.env.VITE_SITE_URL ?? 'https://promptalong.vercel.app').replace(/\/$/u, '');

if (!existsSync(join(dist, 'index.html'))) {
  console.error('web-assets: build the site first (pnpm --filter @promptalong/web build)');
  process.exit(1);
}
rmSync(www, { recursive: true, force: true });
cpSync(dist, www, {
  recursive: true,
  filter: (from) =>
    !from.endsWith('.map') &&
    !['sitemap.xml', 'robots.txt', 'app-config.json', '.vite'].includes(basename(from)) &&
    (!from.endsWith('.html') || basename(from) === 'index.html'),
});

const vercel = JSON.parse(readFileSync(join(here, '../../web/vercel.json'), 'utf8'));
const policy = vercel.headers
  .find((h) => h.source === '/(.*)')
  .headers.find((h) => h.key === 'Content-Security-Policy')
  .value.replace("connect-src 'self'", `connect-src 'self' ${site}`)
  .replace(/; frame-ancestors [^;]+/u, ''); // (only works as a header)
const file = join(www, 'index.html');
const html = readFileSync(file, 'utf8');
writeFileSync(
  file,
  html.replace(
    '<head>',
    `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
  ),
);
console.log('web-assets: apps/android/www is ready');
