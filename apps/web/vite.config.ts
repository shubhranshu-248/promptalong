import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

interface VercelConfig {
  rewrites: { source: string; destination: string }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
}

/**
 * `vite preview` (used by the end-to-end tests) sends the same security headers as production
 * (vercel.json), so a policy change that breaks the app fails the tests. Only the local relay and
 * a local Supabase stack are added to connect-src.
 */
function productionHeaders(): Record<string, string> {
  const vercel = JSON.parse(
    readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'),
  ) as VercelConfig;
  const out: Record<string, string> = {};
  for (const h of vercel.headers.find((x) => x.source === '/(.*)')?.headers ?? []) {
    if (h.key === 'Strict-Transport-Security') continue; // http://localhost
    out[h.key] =
      h.key === 'Content-Security-Policy'
        ? h.value.replace(
            'connect-src ',
            'connect-src ws://localhost:8787 http://localhost:8787 http://127.0.0.1:54321 ws://127.0.0.1:54321 ',
          )
        : h.value;
  }
  return out;
}

/**
 * The addresses vercel.json rewrites to a page. The page is named without ".html": with cleanUrls
 * on, Vercel answers a rewrite to "/app.html" with the 404 page.
 */
function rewritesTo(page: string): RegExp[] {
  const vercel = JSON.parse(
    readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'),
  ) as VercelConfig;
  return vercel.rewrites
    .filter((r) => r.destination === page)
    .map((r) => new RegExp(`^${r.source.replace(/:\w+\*/u, '.*')}$`, 'u'));
}

/**
 * Public address of the site, used for the link-preview tags (they need absolute URLs). Defaults
 * to the Vercel address; set VITE_SITE_URL when the app moves to its own domain.
 */
const SITE_URL = (process.env.VITE_SITE_URL ?? 'https://promptalong.vercel.app').replace(/\/$/, '');

/**
 * `vite preview` serves the built site the way Vercel does (vercel.json): pages built ahead of
 * time by name ("/about" -> about.html), rooms, the lobby and the admin panel from
 * app.html, /demo moved home, and the 404 page for anything else.
 */
function previewLikeVercel(): Plugin {
  return {
    name: 'promptalong-preview-routes',
    configurePreviewServer(server) {
      const outDir = server.config.build.outDir;
      const appPages = rewritesTo('/app');
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '/').split('?')[0] ?? '/';
        if (path === '/demo') {
          res.statusCode = 301;
          res.setHeader('location', '/');
          res.end();
          return;
        }
        if (path === '/' || path.includes('.') || path.startsWith('/@')) {
          next();
          return;
        }
        if (appPages.some((source) => source.test(path))) {
          req.url = '/app.html';
          next();
          return;
        }
        const page = `${path.replace(/\/$/u, '')}.html`;
        if (existsSync(join(outDir, page))) {
          req.url = page;
          next();
          return;
        }
        res.statusCode = 404;
        res.setHeader('content-type', 'text/html; charset=utf-8');
        for (const [k, v] of Object.entries(productionHeaders())) res.setHeader(k, v);
        res.end(readFileSync(join(outDir, '404.html')));
      });
    },
  };
}

function siteMeta(): Plugin {
  return {
    name: 'promptalong-site-meta',
    transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', SITE_URL),
  };
}

/**
 * Builds for automated tests (VITE_TEST_MODEL=1, and every unit test) include the scripted test
 * model; the site's own build does not contain it at all (ADR-013).
 */
const TEST_MODEL = process.env.VITE_TEST_MODEL === '1' || process.env.VITEST === 'true';

export default defineConfig({
  define: { __TEST_MODEL__: JSON.stringify(TEST_MODEL), __SITE_URL__: JSON.stringify(SITE_URL) },
  plugins: [react(), tailwindcss(), siteMeta(), previewLikeVercel()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true, headers: productionHeaders() },
  build: {
    target: 'es2022',
    sourcemap: true,
    // scripts/prerender.mjs reads it to preload the room's code from app.html
    manifest: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    css: false,
    env: { VITE_REALTIME: 'none' },
  },
});
