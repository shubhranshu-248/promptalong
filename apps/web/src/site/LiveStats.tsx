import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './motion';
import { fetchPublicStats, type PublicStats } from './stats';

/** Counts up to `to` once (or shows it at once when motion is reduced). */
function Count({ to }: { to: number }) {
  const [shown, setShown] = useState(to);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || prefersReducedMotion() || to === 0) {
      setShown(to);
      return;
    }
    first.current = false;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 900);
      setShown(Math.round(to * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [to]);
  return <span className="pa-count">{shown.toLocaleString('en-IN')}</span>;
}

const ITEMS: { key: keyof PublicStats; label: string }[] = [
  { key: 'roomsOpenNow', label: 'rooms open right now' },
  { key: 'peopleNow', label: 'people in rooms right now' },
  { key: 'roomsThisWeek', label: 'rooms started this week' },
  { key: 'promptsThisWeek', label: 'prompts sent this week' },
];

/**
 * The home page's live strip: counts only, refreshed every 30 s while the page is visible. The
 * space is kept from the first paint, so nothing below it moves when the numbers arrive.
 */
export function LiveStats() {
  const [stats, setStats] = useState<PublicStats | null | undefined>(undefined);
  useEffect(() => {
    const ctrl = new AbortController();
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void fetchPublicStats(ctrl.signal).then((s) => {
        if (!ctrl.signal.aborted) setStats(s);
      });
    };
    // after the page has painted: the numbers are never in the way of the first view
    const idle = window.setTimeout(load, 600);
    const every = window.setInterval(load, 30_000);
    return () => {
      ctrl.abort();
      window.clearTimeout(idle);
      window.clearInterval(every);
    };
  }, []);
  return (
    <section
      aria-label="PromptAlong right now"
      className="mx-auto max-w-[1180px] px-4 md:px-6"
      data-testid="live-stats"
    >
      <dl
        className="grid min-h-[92px] grid-cols-2 gap-4 rounded-[22px] border border-border bg-surface px-5 py-4 md:grid-cols-4"
        aria-live="polite"
        aria-busy={stats === undefined}
      >
        {ITEMS.map((item) => (
          <div key={item.key} className="flex flex-col">
            <dt className="order-2 text-xs text-text-muted">{item.label}</dt>
            <dd className="order-1 m-0 font-display text-[26px] font-bold tracking-[-0.03em]">
              {stats ? <Count to={stats[item.key]} /> : <span aria-hidden="true">–</span>}
            </dd>
          </div>
        ))}
      </dl>
      {stats === null ? <p className="sr-only">Live numbers are not available right now.</p> : null}
    </section>
  );
}
