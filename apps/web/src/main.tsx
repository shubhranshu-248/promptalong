import { allowTestModel } from '@promptalong/providers';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { createBrowserRouter, matchRoutes, type HydrationState } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { isNativeApp } from './native';
import { routes } from './router';
import { watchErrors } from './site/errors';
import { applyThemePreference } from './theme';
import './styles/app.css';

// test builds only: the scripted test model (removed from the site's own build)
if (__TEST_MODEL__) allowTestModel(true);
applyThemePreference();
watchErrors();
// "Same as device": follow the device when its setting changes
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  applyThemePreference();
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

/**
 * Public pages arrive as finished HTML (built ahead of time, for speed and search engines) with
 * their route data in <script id="pa-data" type="application/json">: the app takes over that
 * HTML instead of drawing it again. Every other page (rooms, the lobby) starts from an empty shell.
 */
interface PageData {
  path: string;
  hydration: HydrationState;
  /** the site's settings when the page was built */
  config?: unknown;
}

function pageData(): PageData | null {
  const el = document.getElementById('pa-data');
  if (!el?.textContent) return null;
  try {
    const data = JSON.parse(el.textContent) as PageData;
    return data.path === window.location.pathname ? data : null;
  } catch {
    return null;
  }
}

const start = (hydrationData?: HydrationState) => {
  const router = createBrowserRouter(routes, hydrationData ? { hydrationData } : {});
  if (isNativeApp()) {
    void import('./native-app').then(({ startNativeApp }) => {
      startNativeApp(router);
    });
  }
  return (
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  );
};

const data = root.hasChildNodes() ? pageData() : null;
if (data) {
  globalThis.__PA_CONFIG__ = data.config;
  // the page's own code must be loaded before the app takes over its HTML
  await Promise.all(
    (matchRoutes(routes, window.location) ?? []).map(async ({ route }) => {
      if (typeof route.lazy !== 'function') return;
      const loaded = await route.lazy();
      Object.assign(route, { ...loaded, lazy: undefined });
    }),
  );
  hydrateRoot(root, start(data.hydration));
} else {
  root.replaceChildren();
  createRoot(root).render(start());
}
