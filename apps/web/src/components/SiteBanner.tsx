import { cx } from '@promptalong/ui';
import { useState } from 'react';
import { useSiteConfig } from '../site/config';

const SEEN = 'promptalong:banner-seen';

function seen(): string | null {
  try {
    return sessionStorage.getItem(SEEN);
  } catch {
    return null;
  }
}

/**
 * The site's announcement (set in the admin panel). It lies over the bottom of the page, so nothing
 * moves when it arrives; closing it hides it until the browser tab is closed or its text changes.
 */
export function SiteBanner() {
  const { banner, maintenance, maintenanceMessage } = useSiteConfig();
  const [closed, setClosed] = useState<string | null>(null);
  const text = maintenance
    ? maintenanceMessage.trim() || 'PromptAlong is being worked on. New rooms open again soon.'
    : banner.on
      ? banner.text
      : '';
  if (!text || closed === text || seen() === text) return null;
  const warn = maintenance || banner.tone === 'warn';
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[48] flex justify-center p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      <div
        role="status"
        data-testid="site-banner"
        className={cx(
          'pointer-events-auto flex max-w-[640px] items-start gap-3 rounded-2xl border border-border px-4 py-3 text-sm shadow-lg',
          warn ? 'bg-warning-bg text-warning-text' : 'bg-surface text-text',
        )}
      >
        <span className="min-w-0 break-words">{text}</span>
        <button
          type="button"
          className="-my-1 min-h-8 flex-none font-semibold underline"
          onClick={() => {
            setClosed(text);
            try {
              sessionStorage.setItem(SEEN, text);
            } catch {
              // closed for this page only
            }
          }}
        >
          Close
        </button>
      </div>
    </div>
  );
}
