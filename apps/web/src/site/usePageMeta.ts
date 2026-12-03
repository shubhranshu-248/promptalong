import { useEffect } from 'react';
import type { PublicPage } from './pages';

function setMeta(selector: string, attr: 'content' | 'href', value: string): void {
  const el = document.head.querySelector(selector);
  if (el) el.setAttribute(attr, value);
}

/**
 * Keeps the tab title and the link-preview tags right when someone moves between pages inside the
 * app (the first page comes from the server with them already in place).
 */
export function usePageMeta(page: PublicPage): void {
  useEffect(() => {
    document.title = page.title;
    // the public address, also on previews and local builds
    const url = `${__SITE_URL__}${page.path}`;
    setMeta('meta[name="description"]', 'content', page.description);
    setMeta('meta[property="og:title"]', 'content', page.title);
    setMeta('meta[property="og:description"]', 'content', page.description);
    setMeta('meta[property="og:url"]', 'content', url);
    setMeta('link[rel="canonical"]', 'href', url);
  }, [page]);
}
