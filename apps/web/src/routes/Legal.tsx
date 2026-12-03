import { Chip } from '@promptalong/ui';
import { Link, useLoaderData } from 'react-router';
import { SiteFooter } from '../components/SiteFooter';
import { SiteNav } from '../components/SiteNav';
import { LegalMarkdown } from '../site/LegalMarkdown';
import type { LegalPageData } from '../site/legal';
import { PUBLIC_PAGES } from '../site/pages';
import { usePageMeta } from '../site/usePageMeta';

const OTHERS = [
  { slug: 'terms', label: 'Terms of Service' },
  { slug: 'privacy', label: 'Privacy Policy' },
  { slug: 'acceptable-use', label: 'Acceptable Use Policy' },
] as const;

/** /terms, /privacy, /acceptable-use: text from the database, built into static pages. */
export function Legal() {
  const page = useLoaderData<LegalPageData>();
  usePageMeta(PUBLIC_PAGES[page.slug]);
  const updated = new Date(page.updatedAt).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  return (
    <>
      <SiteNav />
      <main className="mx-auto max-w-[760px] px-4 pt-6 pb-16 md:px-8 md:pt-10">
        <Chip tone="accent">Legal</Chip>
        <h1 className="mt-3.5 text-[32px] font-bold tracking-[-0.03em] md:text-[42px]">
          {page.title}
        </h1>
        <p className="mt-2 text-sm text-text-muted" data-testid="legal-updated">
          Last updated {updated} · version {page.version}
        </p>
        <div className="mt-8">
          <LegalMarkdown text={page.body} />
        </div>
        <nav aria-label="Other policies" className="mt-12 border-t border-border pt-6 text-sm">
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            {OTHERS.filter((o) => o.slug !== page.slug).map((o) => (
              <li key={o.slug}>
                <Link to={`/${o.slug}`} className="text-accent underline">
                  {o.label}
                </Link>
              </li>
            ))}
            <li>
              <Link to="/contact" className="text-accent underline">
                Contact and grievances
              </Link>
            </li>
          </ul>
        </nav>
      </main>
      <SiteFooter />
    </>
  );
}
