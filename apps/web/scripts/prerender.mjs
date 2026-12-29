// Writes the public pages as finished HTML after `vite build` (ADR-013: speed and search engines).
//
//   node scripts/prerender.mjs <outDir> <ssrDir>
//
// * index.html, about.html, terms.html, privacy.html, acceptable-use.html, contact.html, 404.html:
//   the page itself, its title / description / canonical / link-preview tags, structured data, and
//   its route data for the browser (<script id="pa-data" type="application/json">).
// * app.html: the empty shell for rooms and the lobby (not for search engines), which preloads
//   the room's code.
// * legal/{slug}.json: the legal pages' text for moving between pages inside the app.
// * sitemap.xml and robots.txt.
// * app-config.json: the two public settings this build uses, for building the Android app the same
//   way (both are in the site's own code anyway; see .env.example).
//
// The legal pages' text comes from the database (list_legal_pages) when VITE_SUPABASE_URL and
// VITE_SUPABASE_ANON_KEY are set, otherwise from apps/web/content/legal (the same text the
// database started with).
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const outDir = resolve(process.argv[2] ?? 'dist');
const ssrDir = resolve(process.argv[3] ?? 'dist-ssr');
const SITE_URL = (process.env.VITE_SITE_URL ?? 'https://promptalong.vercel.app').replace(
  /\/$/u,
  '',
);
const LEGAL = [
  ['terms', 'Terms of Service'],
  ['privacy', 'Privacy Policy'],
  ['acceptable-use', 'Acceptable Use Policy'],
];

const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
// JSON inside <script>: "</script>" and friends must not end the element early
const scriptJson = (v) =>
  JSON.stringify(v)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026');

async function legalPages() {
  const url = process.env.VITE_SUPABASE_URL?.trim();
  const key = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (url && key) {
    try {
      const res = await fetch(`${url.replace(/\/$/u, '')}/rest/v1/rpc/list_legal_pages`, {
        method: 'POST',
        headers: {
          apikey: key,
          authorization: `Bearer ${key}`,
          'content-type': 'application/json',
        },
        body: '{}',
      });
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length === LEGAL.length) {
          console.log('prerender: legal pages from the database');
          return Object.fromEntries(
            rows.map((r) => [
              r.slug,
              {
                slug: r.slug,
                title: r.title,
                body: r.body,
                version: r.version,
                updatedAt: r.updated_at,
              },
            ]),
          );
        }
      }
      console.warn(`prerender: database answered ${String(res.status)}; using the repository copy`);
    } catch (e) {
      console.warn(`prerender: database not reachable (${String(e)}); using the repository copy`);
    }
  }
  const dir = new URL('../content/legal/', import.meta.url);
  return Object.fromEntries(
    LEGAL.map(([slug, title]) => {
      const file = new URL(`${slug}.md`, dir);
      return [
        slug,
        {
          slug,
          title,
          body: readFileSync(file, 'utf8'),
          version: 2,
          updatedAt: '2026-12-29T00:00:00.000Z',
        },
      ];
    }),
  );
}

/** The admin panel's settings (credit line, About text), so the finished pages have them already. */
async function siteConfig() {
  const url = process.env.VITE_SUPABASE_URL?.trim();
  const key = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url.replace(/\/$/u, '')}/rest/v1/rpc/public_config`, {
      method: 'POST',
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    if (!res.ok) return null;
    // an announcement or a switch belongs to the moment, not to a page built hours ago
    const { credit_line, about, prompt_ideas } = await res.json();
    return { credit_line, about, prompt_ideas };
  } catch {
    return null;
  }
}

const { render, PUBLIC_PAGES, FAQ } = await import(
  pathToFileURL(join(ssrDir, 'entry-server.js')).href
);
const template = readFileSync(join(outDir, 'index.html'), 'utf8');
const [legal, config] = await Promise.all([legalPages(), siteConfig()]);

function head(page, extra = '') {
  const url = `${SITE_URL}${page.path === '/' ? '/' : page.path}`;
  return template
    .replace(/<title>[^<]*<\/title>/u, `<title>${esc(page.title)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/>/u,
      `<meta name="description" content="${esc(page.description)}" />`,
    )
    .replace(
      /<meta property="og:title" content="[^"]*" \/>/u,
      `<meta property="og:title" content="${esc(page.title)}" />`,
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/u,
      `<meta property="og:description" content="${esc(page.description)}" />`,
    )
    .replace(
      /<meta property="og:url" content="[^"]*" \/>/u,
      `<meta property="og:url" content="${esc(url)}" />`,
    )
    .replace('</head>', `    <link rel="canonical" href="${esc(url)}" />\n${extra}  </head>`);
}

/** The fonts the first view needs, so text does not wait for the stylesheet to find them. */
function fontPreloads() {
  const assets = join(outDir, 'assets');
  const want = [/^inter-latin-400-normal-.*\.woff2$/u, /^inter-latin-700-normal-.*\.woff2$/u];
  return readdirSync(assets)
    .filter((f) => want.some((re) => re.test(f)))
    .map(
      (f) =>
        `    <link rel="preload" href="/assets/${f}" as="font" type="font/woff2" crossorigin />\n`,
    )
    .join('');
}

const ORG = {
  '@type': 'Organization',
  name: 'PromptAlong',
  url: SITE_URL,
  logo: `${SITE_URL}/icons/icon-512.png`,
  founder: [{ '@type': 'Person', name: 'Shubhranshu Sahu' }],
};

function structured(key) {
  const graph = [ORG];
  if (key === 'home') {
    graph.push(
      {
        '@type': 'WebSite',
        name: 'PromptAlong',
        url: SITE_URL,
      },
      {
        '@type': 'WebApplication',
        name: 'PromptAlong',
        url: SITE_URL,
        applicationCategory: 'ProductivityApplication',
        operatingSystem: 'Any (web browser)',
        description: PUBLIC_PAGES.home.description,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' },
        browserRequirements: 'Requires JavaScript. In-browser models need WebGPU.',
      },
      {
        '@type': 'FAQPage',
        mainEntity: FAQ.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    );
  }
  return `    <script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': graph })}</script>\n`;
}

const fonts = fontPreloads();
const pages = [
  ['home', 'index.html'],
  ['about', 'about.html'],
  ['terms', 'terms.html'],
  ['privacy', 'privacy.html'],
  ['acceptable-use', 'acceptable-use.html'],
  ['contact', 'contact.html'],
];

for (const [key, file] of pages) {
  const page = PUBLIC_PAGES[key];
  const { html, hydration } = await render(page.path, legal, config);
  const data = `<script id="pa-data" type="application/json">${scriptJson({ path: page.path, hydration, config })}</script>`;
  const out = head(page, fonts + structured(key)).replace(
    '<div id="root"></div>',
    `<div id="root">${html}</div>\n    ${data}`,
  );
  writeFileSync(join(outDir, file), out);
  console.log(`prerender: ${page.path} -> ${file} (${String(Math.round(out.length / 1024))} KB)`);
}

// 404: the "not found" page, for search engines too (served with status 404)
{
  const notFound = {
    path: '/404',
    title: 'Page not found - PromptAlong',
    description: PUBLIC_PAGES.home.description,
  };
  const { html } = await render('/this-page-does-not-exist', legal);
  writeFileSync(
    join(outDir, '404.html'),
    head(notFound, '    <meta name="robots" content="noindex" />\n').replace(
      '<div id="root"></div>',
      `<div id="root">${html}</div>`,
    ),
  );
}

// app.html: rooms and the lobby start from this empty shell; it fetches the room's code at once
// instead of after the router has started
{
  const manifest = JSON.parse(readFileSync(join(outDir, '.vite', 'manifest.json'), 'utf8'));
  const seen = new Set();
  const preload = [];
  const walk = (key) => {
    const chunk = manifest[key];
    if (!chunk || seen.has(key)) return;
    seen.add(key);
    if (!chunk.isEntry) preload.push(`/${chunk.file}`);
    for (const dep of chunk.imports ?? []) walk(dep);
  };
  walk('src/room/RoomPage.tsx');
  const links = preload
    .map((href) => `    <link rel="modulepreload" href="${href}" crossorigin />\n`)
    .join('');
  const shell = template.replace(
    '</head>',
    `    <meta name="robots" content="noindex" />\n${fonts}${links}  </head>`,
  );
  writeFileSync(join(outDir, 'app.html'), shell);
  console.log(`prerender: app.html preloads ${String(preload.length)} room chunks`);
}

// the legal pages' text for moving between pages inside the app
mkdirSync(join(outDir, 'legal'), { recursive: true });
for (const [slug] of LEGAL) {
  writeFileSync(join(outDir, 'legal', `${slug}.json`), JSON.stringify(legal[slug]));
}

// sitemap and robots
const today = new Date().toISOString().slice(0, 10);
const lastmod = (key) => (key in legal ? String(legal[key].updatedAt).slice(0, 10) : today);
writeFileSync(
  join(outDir, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages
  .map(([key]) => {
    const p = PUBLIC_PAGES[key];
    return `  <url><loc>${SITE_URL}${p.path === '/' ? '/' : p.path}</loc><lastmod>${lastmod(key)}</lastmod><priority>${key === 'home' ? '1.0' : key === 'about' ? '0.8' : '0.4'}</priority></url>`;
  })
  .join('\n')}
</urlset>
`,
);
writeFileSync(
  join(outDir, 'robots.txt'),
  `User-agent: *
Allow: /
Disallow: /r/
Disallow: /new

Sitemap: ${SITE_URL}/sitemap.xml
`,
);
if (existsSync(join(outDir, '.vite')) && statSync(join(outDir, '.vite')).isDirectory()) {
  // the manifest is for this script only
}
console.log('prerender: done');

if (process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY) {
  writeFileSync(
    join(outDir, 'app-config.json'),
    JSON.stringify({
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL.trim(),
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY.trim(),
    }),
  );
}
