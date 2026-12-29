import { buttonClass, Card, Chip } from '@promptalong/ui';
import { Link } from 'react-router';
import { SiteFooter } from '../components/SiteFooter';
import { SiteNav } from '../components/SiteNav';
import { useSiteConfig } from '../site/config';
import { LegalMarkdown } from '../site/LegalMarkdown';
import { PUBLIC_PAGES } from '../site/pages';
import { usePageMeta } from '../site/usePageMeta';

const FACTS = [
  { big: '16', text: 'people per room with live cursors' },
  { big: '3', text: 'ways to reach a model: in-browser, your key, Ollama' },
  { big: 'Rs 0', text: 'to run - free tiers and open source only' },
];

const HIGHLIGHTS = [
  {
    title: 'Collaborative prompt editor',
    body: 'Live cursors, edits that merge without conflicts (Yjs) and authorship on every part of the prompt.',
  },
  {
    title: 'Context transparency',
    body: 'Everyone attaches context; the panel shows the exact payload byte-for-byte with a live token budget.',
  },
  {
    title: 'Any model',
    body: 'An API key of any provider, added once by the host for the whole room, a free model that runs in the browser, or Ollama on your laptop. Long prompts and files are fine: up to 1 MB per context item.',
  },
  {
    title: 'Voice',
    body: 'A call for up to 5 people in every session, never recorded. Speak a prompt instead of typing it. The host can have a call written down, with everyone told.',
  },
  {
    title: 'A chat for the plan',
    body: 'Every room starts with General: a plain group chat with replies, reactions and @mentions, and no AI. Then the room’s own session for the shared prompt, and private sessions the host adds.',
  },
] as const;

/** /about: what PromptAlong is, its features, privacy, and who built it. */
export function About() {
  usePageMeta(PUBLIC_PAGES.about);
  // the admin panel can replace the page's text
  const custom = useSiteConfig().about.trim();
  if (custom) {
    return (
      <>
        <SiteNav />
        <main className="mx-auto max-w-[720px] px-4 pt-6 pb-12 md:px-8 md:pt-8">
          <Chip tone="accent">About</Chip>
          <h1 className="mt-3.5 mb-5 text-[32px] font-bold md:text-[44px]">
            One prompt, many hands.
          </h1>
          <LegalMarkdown text={custom} />
        </main>
        <SiteFooter />
      </>
    );
  }
  return (
    <>
      <SiteNav />
      <main className="mx-auto max-w-[720px] px-4 pt-6 pb-12 md:px-8 md:pt-8">
        <Chip tone="accent">About</Chip>
        <h1 className="mt-3.5 text-[32px] font-bold md:text-[44px]">One prompt, many hands.</h1>
        <p className="mt-2.5 leading-relaxed text-text-muted">
          PromptAlong is a real-time multiplayer prompting workspace. A team writes one prompt
          together with live cursors, presses Send once, and everyone watches the same answer stream
          in. It sits on top of the models you already have - including free ones.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link to="/new" className={`${buttonClass({ variant: 'primary' })} rounded-pill`}>
            Start a room
          </Link>
          <Link to="/new#join" className={`${buttonClass()} rounded-pill`}>
            Join with a code
          </Link>
        </div>
        <ul className="mt-7 grid grid-cols-1 gap-3 p-0 md:grid-cols-3" role="list">
          {FACTS.map((f) => (
            <li key={f.big} className="list-none">
              <Card className="h-full p-3.5">
                <b className="block font-display text-[22px] leading-tight font-semibold">
                  {f.big}
                </b>
                <span className="text-xs text-text-muted">{f.text}</span>
              </Card>
            </li>
          ))}
        </ul>

        <h2 className="mt-10 text-xl font-bold">What it does</h2>
        <dl className="mt-3 flex flex-col gap-3.5">
          {HIGHLIGHTS.map((h) => (
            <div key={h.title}>
              <dt className="text-[15px] font-semibold">{h.title}</dt>
              <dd className="m-0 mt-0.5 text-sm leading-relaxed text-text-muted">{h.body}</dd>
            </div>
          ))}
        </dl>

        <h2 id="privacy" className="mt-10 text-xl font-bold">
          Your key stays yours
        </h2>
        <ul className="mt-2.5 list-disc space-y-1.5 pl-[18px] text-sm">
          <li>
            A model key you add is kept only in your browser, never in the room or an export. Some
            providers do not accept calls from web pages: those pass through our forwarder, which
            stores nothing.
          </li>
          <li>
            Prompts, answers and context live in the room you share. A room closes after 5 days
            without use and is deleted 30 days later.
          </li>
          <li>Nobody at PromptAlong can open a room: the admin panel shows numbers only.</li>
          <li>No accounts, no ads, no tracking scripts, no third-party fonts.</li>
        </ul>
        <p className="mt-3 text-sm text-text-muted">
          Details in the{' '}
          <Link to="/privacy" className="text-accent underline">
            Privacy Policy
          </Link>
          , the{' '}
          <Link to="/terms" className="text-accent underline">
            Terms of Service
          </Link>{' '}
          and the{' '}
          <Link to="/acceptable-use" className="text-accent underline">
            Acceptable Use Policy
          </Link>
          . Questions or a grievance:{' '}
          <Link to="/contact" className="text-accent underline">
            Contact
          </Link>
          .
        </p>

        <h2 className="mt-10 text-xl font-bold">Built with</h2>
        <p className="mt-2.5 text-sm text-text-muted">
          React, TypeScript, Yjs, TipTap, Supabase and Vercel.
        </p>

        <h2 className="mt-10 text-xl font-bold">Team</h2>
        <p className="mt-2.5 text-sm text-text-muted">
          Made by Shubh (Shubhranshu Sahu) and Sidak (Sidak Kaur Gurpreet Singh Sachdev).
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
