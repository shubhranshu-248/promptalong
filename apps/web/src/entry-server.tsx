/* eslint-disable react-refresh/only-export-components -- built for the server, never hot-reloaded */
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import {
  StaticRouterProvider,
  createStaticHandler,
  createStaticRouter,
  type HydrationState,
} from 'react-router';
import { routes } from './router';
import type { LegalPageData, LegalSlug } from './site/legal';

export { FAQ } from './site/faq';
export { PUBLIC_PAGES } from './site/pages';

/**
 * Builds one public page as HTML (scripts/prerender.mjs). The legal pages' text is handed in (from
 * the database at build time); the page's route data goes into the HTML so the browser takes the
 * page over without loading it again.
 */
export async function render(
  path: string,
  legal: Partial<Record<LegalSlug, LegalPageData>>,
  config: unknown = null,
): Promise<{ html: string; hydration: HydrationState; status: number }> {
  globalThis.__PA_LEGAL__ = legal;
  globalThis.__PA_CONFIG__ = config;
  const handler = createStaticHandler(routes);
  const context = await handler.query(new Request(`https://promptalong.local${path}`));
  if (context instanceof Response) throw new Error(`${path}: redirect, not a page`);
  const router = createStaticRouter(handler.dataRoutes, context);
  const html = renderToString(
    <StrictMode>
      <StaticRouterProvider router={router} context={context} hydrate={false} />
    </StrictMode>,
  );
  return {
    html,
    hydration: {
      loaderData: context.loaderData,
      actionData: context.actionData,
      errors: context.errors,
    },
    status: context.statusCode,
  };
}
