import { AvatarStack, buttonClass, type Person } from '@promptalong/ui';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { MadeWith } from '../components/MadeWith';
import { SiteFooter } from '../components/SiteFooter';
import { Reveal } from '../components/Reveal';
import { SiteNav } from '../components/SiteNav';
import { FAQ } from '../site/faq';
import { LiveStats } from '../site/LiveStats';
import { prefersReducedMotion } from '../site/motion';
import { PUBLIC_PAGES } from '../site/pages';
import { usePageMeta } from '../site/usePageMeta';

const PEOPLE: Person[] = [
  { id: 'aarav', name: 'Aarav Rao', slot: 1 },
  { id: 'meera', name: 'Meera Kulkarni', slot: 2 },
  { id: 'kabir', name: 'Kabir Shah', slot: 3 },
];

const FEATURES = [
  {
    slot: 1,
    title: 'One prompt, many hands',
    body: 'Live cursors on a single prompt. One Send, and the same answer streams to every screen.',
  },
  {
    slot: 2,
    title: 'Plan first, then prompt',
    body: 'Every room has General, a plain group chat with replies and @mentions, and a voice call for up to 5 people.',
  },
  {
    slot: 3,
    title: 'Exactly what is sent',
    body: 'Everyone attaches their own notes and files. You see the request byte for byte, with a live token count.',
  },
  {
    slot: 5,
    title: 'Any model, one key',
    body: 'The host adds a key of any AI provider and the whole room uses it. Or use a free model that runs in the browser.',
  },
] as const;

const STEPS = [
  {
    title: 'Plan in General',
    body: 'Start a room, share the code, and agree on the plan in the room’s chat.',
  },
  {
    title: 'Write one prompt together',
    body: 'Open the room’s session: everyone types into the same prompt, each part keeps its author.',
  },
  {
    title: 'One answer for everyone',
    body: 'Anyone presses Send. The answer streams in on every screen, and stays in the room.',
  },
] as const;

const USE_CASES = [
  {
    title: 'Hackathon teams',
    body: 'Write the pitch prompt in one room instead of pasting prompts between laptops.',
  },
  {
    title: 'Study groups',
    body: 'Ask the hard question together and read one answer, with each person’s notes attached.',
  },
  {
    title: 'Project teams',
    body: 'Keep the whole conversation in one shared place, and export it as a PDF when you are done.',
  },
] as const;

type Slot = 1 | 2 | 3 | 5;
const slotStyle = (slot: Slot) =>
  ({
    '--p': `var(--p-${String(slot)})`,
    '--pl': `var(--p-${String(slot)}-label)`,
  }) as CSSProperties;

/** Text written by one person: underlined in their colour. */
function Authored({ slot, children }: { slot: Slot; children: ReactNode }) {
  return (
    <span style={slotStyle(slot)} className="shadow-[inset_0_-2px_0_var(--p)]">
      {children}
    </span>
  );
}

/** Someone's live cursor with a name tag. */
function Cursor({ slot, name }: { slot: Slot; name: string }) {
  return (
    <span
      style={slotStyle(slot)}
      className="relative -mx-px inline-block h-[1.25em] w-0.5 bg-[var(--p)] align-text-bottom"
    >
      <span className="absolute bottom-full -left-px rounded-[3px_3px_3px_0] bg-[var(--p)] px-1 py-0.5 text-[10.5px] leading-none font-semibold whitespace-nowrap text-[var(--pl)]">
        {name}
      </span>
    </span>
  );
}

const ANSWER =
  'Last semester, Ishita lost her ID card two days before exams. She found it - but only after three days of asking around. Our app turns that into three minutes.';

/**
 * The answer in the preview, streaming word by word and starting over (an illustration, no
 * model). The server and people who prefer less motion see the whole sentence, still.
 */
function useStreamed(text: string): string {
  const words = useMemo(() => text.split(' '), [text]);
  const [count, setCount] = useState(words.length);
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let n = 12;
    const id = window.setInterval(() => {
      n = n >= words.length + 14 ? 4 : n + 1;
      setCount(Math.min(n, words.length));
    }, 140);
    return () => {
      window.clearInterval(id);
    };
  }, [words]);
  return words.slice(0, count).join(' ');
}

/** A room: the streaming answer above, the shared composer with three people below. */
function RoomPreview() {
  const answer = useStreamed(ANSWER);
  return (
    <figure
      className="m-0 rounded-[28px] border border-border bg-bg p-4 shadow-lg md:p-5"
      aria-label="Preview of a shared room"
    >
      <div className="mb-4 flex items-center gap-2">
        <AvatarStack people={PEOPLE} />
        <span className="text-sm text-text-muted">3 people in “Hackathon pitch”</span>
      </div>
      <div className="h-[136px] overflow-hidden px-1 text-[15px] leading-relaxed md:h-[112px]">
        <p className="mb-1.5 flex items-center gap-1.5 text-xs text-text-muted">
          <span className="pa-live-dot" aria-hidden="true" />
          Answering for 3 people
        </p>
        <span aria-hidden="true">{answer}</span>
        <span className="sr-only">{ANSWER}</span>
        <span aria-hidden="true" className="pa-stream-caret" />
      </div>
      <div className="relative mt-5 rounded-[22px] border border-border bg-surface px-4 pt-6 pb-3 shadow-md">
        <div className="pa-strands" aria-hidden="true">
          <i style={{ background: 'var(--p-1)' }} data-active="" />
          <i style={{ background: 'var(--p-2)' }} data-active="" />
          <i style={{ background: 'var(--p-3)' }} data-active="" />
        </div>
        <p className="text-[15px] leading-[2.2]">
          Draft a 2-minute pitch for <Authored slot={1}>our campus lost-and-found app</Authored>
          <Cursor slot={1} name="Aarav" />.{' '}
          <Authored slot={2}>Judges care about real users, so open with a story</Authored>
          <Cursor slot={2} name="Meera" /> and <Authored slot={3}>end with one clear ask</Authored>
          <Cursor slot={3} name="Kabir" />.
        </p>
        <div className="mt-2 flex items-center justify-end">
          <span className="pa-send" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </span>
        </div>
      </div>
    </figure>
  );
}

export function Landing() {
  usePageMeta(PUBLIC_PAGES.home);
  return (
    <>
      <SiteNav />
      <main>
        <header className="mx-auto grid max-w-[1180px] grid-cols-1 items-center gap-10 px-4 pt-8 pb-14 md:grid-cols-[1fr_1fr] md:gap-14 md:px-6 md:pt-16 md:pb-20">
          <div>
            <h1 className="text-[44px] leading-[1.02] font-bold tracking-[-0.045em] md:text-[68px]">
              Everyone prompts.
              <br />
              One answer.
            </h1>
            <p className="mt-6 max-w-[500px] text-[17px] leading-relaxed text-text-muted md:text-[19px]">
              Write one prompt together with live cursors, press Send once, and watch the same
              answer arrive on every screen. Like a sing-along, but for AI.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/new"
                className={`${buttonClass({ variant: 'primary', size: 'lg' })} flex-1 rounded-pill md:flex-none`}
              >
                Start a room
              </Link>
              <Link
                to="/new#join"
                className={`${buttonClass({ size: 'lg' })} flex-1 rounded-pill md:flex-none`}
              >
                Join with a code
              </Link>
            </div>
            <p className="mt-4 text-sm text-text-muted">
              Free, no sign-up, for ages 18+. Your model key stays in your browser.
            </p>
          </div>
          <RoomPreview />
        </header>

        <LiveStats />

        <section aria-labelledby="different" className="mt-14 border-y border-border bg-surface">
          <h2 id="different" className="sr-only">
            What makes it different
          </h2>
          <div className="mx-auto grid max-w-[1180px] grid-cols-1 gap-x-10 gap-y-8 px-4 py-14 md:grid-cols-2 md:px-6 lg:grid-cols-4">
            {FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={i * 80}>
                <span
                  aria-hidden="true"
                  className="block h-[3px] w-10 rounded-pill"
                  style={{ background: `var(--p-${String(f.slot)})` }}
                />
                <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em]">{f.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-text-muted">{f.body}</p>
              </Reveal>
            ))}
          </div>
        </section>

        <section aria-labelledby="how" className="mx-auto max-w-[1180px] px-4 pt-16 pb-4 md:px-6">
          <h2 id="how" className="text-[28px] font-bold tracking-[-0.03em] md:text-[36px]">
            How a room works
          </h2>
          <ol className="mt-8 grid grid-cols-1 gap-4 p-0 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <Reveal
                as="li"
                key={step.title}
                delay={i * 100}
                className="pa-lift list-none rounded-[22px] border border-border bg-surface p-5"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 place-items-center rounded-full font-display text-sm font-bold"
                  style={{
                    background: `var(--p-${String(i + 1)})`,
                    color: `var(--p-${String(i + 1)}-label)`,
                  }}
                >
                  {i + 1}
                </span>
                <h3 className="mt-4 text-lg font-semibold tracking-[-0.02em]">{step.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-text-muted">{step.body}</p>
              </Reveal>
            ))}
          </ol>
        </section>

        <section aria-labelledby="who" className="mx-auto max-w-[1180px] px-4 py-14 md:px-6">
          <h2 id="who" className="text-[28px] font-bold tracking-[-0.03em] md:text-[36px]">
            Made for teams that think together
          </h2>
          <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
            {USE_CASES.map((u, i) => (
              <Reveal key={u.title} delay={i * 80}>
                <h3 className="text-lg font-semibold tracking-[-0.02em]">{u.title}</h3>
                <p className="mt-1.5 text-[15px] leading-relaxed text-text-muted">{u.body}</p>
              </Reveal>
            ))}
          </div>
        </section>

        <section aria-labelledby="faq" className="mx-auto max-w-[860px] px-4 pb-16 md:px-6">
          <h2 id="faq" className="text-[28px] font-bold tracking-[-0.03em] md:text-[36px]">
            Questions
          </h2>
          <div className="mt-6 flex flex-col gap-2">
            {FAQ.map((f) => (
              <details
                key={f.q}
                className="group rounded-2xl border border-border bg-surface px-5 py-4 open:bg-surface-2"
              >
                <summary className="cursor-pointer list-none text-[16px] font-semibold marker:hidden">
                  <span className="flex items-center justify-between gap-4">
                    {f.q}
                    <span
                      aria-hidden="true"
                      className="text-text-muted transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </span>
                </summary>
                <p className="mt-2 text-[15px] leading-relaxed text-text-muted">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <Reveal
          as="section"
          className="mx-auto mb-16 flex max-w-[1180px] flex-col items-center gap-4 px-4 text-center md:px-6"
        >
          <div className="w-full rounded-[28px] bg-text px-6 py-12 text-bg md:py-16">
            <h2 className="text-[28px] font-bold tracking-[-0.03em] md:text-[36px]">
              Start a room in ten seconds
            </h2>
            <p className="mx-auto mt-3 max-w-[460px] text-[15px] opacity-75">
              No sign-up. Share the code, plan in General, and write your first prompt together.
            </p>
            <Link
              to="/new"
              className="mt-7 inline-flex h-12 items-center rounded-pill bg-bg px-6 font-semibold text-text no-underline hover:opacity-90"
            >
              Start a room
            </Link>
          </div>
        </Reveal>
      </main>
      <SiteFooter credit={false} />
      {/* the credit line stays on the home screen, in both themes */}
      <div className="h-16" aria-hidden="true" />
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center pb-[max(12px,env(safe-area-inset-bottom))]">
        <MadeWith
          className="pointer-events-auto rounded-pill border border-border bg-surface/90 px-4 py-1.5 text-sm shadow-sm backdrop-blur"
          testId="made-by-pinned"
        />
      </div>
    </>
  );
}
