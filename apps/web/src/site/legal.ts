export type LegalSlug = 'terms' | 'privacy' | 'acceptable-use';

export interface LegalPageData {
  slug: LegalSlug;
  title: string;
  body: string;
  version: number;
  updatedAt: string;
}

declare global {
  /** set by the build while it writes the static pages (the text then comes from the database) */
  var __PA_LEGAL__: Partial<Record<LegalSlug, LegalPageData>> | undefined;
}

/**
 * A legal page's text: during the build from the database, in the browser from the file the
 * build wrote next to the page (/legal/{slug}.json). The first page a visitor opens already has
 * it in the HTML.
 */
export async function loadLegal(slug: LegalSlug): Promise<LegalPageData> {
  const built = globalThis.__PA_LEGAL__?.[slug];
  if (built) return built;
  const res = await fetch(`/legal/${slug}.json`);
  if (!res.ok) throw new Error(`${slug}: ${String(res.status)}`);
  return (await res.json()) as LegalPageData;
}
