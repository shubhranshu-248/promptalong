import { Button } from '@promptalong/ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { LegalMarkdown } from '../site/LegalMarkdown';
import { explain, useAdminData, type AdminApi } from './api';
import { fieldClass, fmt, when, type Question } from './format';
import { Choice, Confirm, Panel, Section, Tag, Wait } from './ui';

type Settings = Record<string, unknown>;
interface SettingsData {
  settings: Settings;
  defaults: Settings;
}

const textOf = (v: unknown) => (typeof v === 'string' ? v : '');

function useSaver(api: AdminApi, reload: () => void) {
  const [note, setNote] = useState<{ key: string; text: string; bad: boolean } | null>(null);
  const save = async (key: string, value: unknown): Promise<string | null> => {
    const res = await api.call('admin_save_setting', { p_key: key, p_value: value });
    const problem = res.ok ? null : explain(res.reason);
    setNote({
      key,
      text: problem ?? 'Saved. The site follows within a few minutes.',
      bad: !res.ok,
    });
    if (res.ok) reload();
    return problem;
  };
  const say = (key: string): ReactNode =>
    note?.key === key ? (
      <span role="status" className={`text-xs ${note.bad ? 'text-danger' : 'text-text-muted'}`}>
        {note.text}
      </span>
    ) : null;
  return { save, say };
}

function Switch({
  label,
  help,
  on,
  onChange,
  after,
}: {
  label: string;
  help: string;
  on: boolean;
  onChange: (on: boolean) => void;
  after?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-4 border-b border-border py-3.5 last:border-0">
      <div className="flex-1">
        <span id={id} className="text-sm font-medium">
          {label}
        </span>
        <p className="text-xs text-text-muted">{help}</p>
        {after}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={id}
        onClick={() => {
          onChange(!on);
        }}
        className={`relative h-7 w-12 flex-none rounded-pill border border-border-strong transition-colors ${on ? 'bg-accent' : 'bg-surface-2'}`}
      >
        <span
          className={`absolute top-[3px] size-5 rounded-full transition-[left] ${on ? 'left-[23px] bg-surface' : 'left-[3px] bg-text-muted'}`}
        />
      </button>
    </div>
  );
}

const NUMBERS = [
  ['room_idle_days', 'Days without use before a room closes', 1, 90],
  ['keep_closed_days', 'Days a closed room is kept before it is deleted', 1, 90],
  ['rooms_per_hour', 'New rooms per person and hour', 1, 100],
  ['joins_per_hour', 'Joins per person and hour', 5, 500],
  ['sessions_per_room', 'Private sessions a host can add to a room', 1, 60],
] as const;

export function Switches({ api }: { api: AdminApi }) {
  const all = useAdminData<SettingsData>(api, 'admin_settings');
  const { save, say } = useSaver(api, all.reload);
  const [question, setQuestion] = useState<Question | null>(null);
  const [cleaned, setCleaned] = useState<string | null>(null);
  const flip = (key: string, on: boolean, off: string) => {
    // switching something off for everyone asks first; switching it back on does not
    const stops = key === 'maintenance' ? on : !on;
    if (!stops) {
      void save(key, on);
      return;
    }
    setQuestion({
      title: off,
      text: 'It takes effect for everyone at once. Rooms that are already open go on. You can switch it back here any time.',
      action: 'Yes, do it',
      run: () => save(key, on),
    });
  };
  return (
    <Wait of={all}>
      {({ settings, defaults }) => (
        <>
          <Section title="Switches">
            <Panel className="py-0">
              <Switch
                label="Maintenance mode"
                help="Nobody can start or join a room. The site shows your maintenance message."
                on={settings.maintenance === true}
                onChange={(on) => {
                  flip('maintenance', on, 'Turn on maintenance mode?');
                }}
                after={say('maintenance')}
              />
              <Switch
                label="New rooms"
                help="People can start rooms."
                on={settings.allow_create === true}
                onChange={(on) => {
                  flip('allow_create', on, 'Stop new rooms?');
                }}
                after={say('allow_create')}
              />
              <Switch
                label="Joining"
                help="New people can join rooms. People who were in a room can always come back."
                on={settings.allow_join === true}
                onChange={(on) => {
                  flip('allow_join', on, 'Stop new people from joining?');
                }}
                after={say('allow_join')}
              />
              <Switch
                label="Voice calls"
                help="People in a session can talk to each other."
                on={settings.allow_voice === true}
                onChange={(on) => {
                  flip('allow_voice', on, 'Switch off voice calls?');
                }}
                after={say('allow_voice')}
              />
            </Panel>
          </Section>
          <Section title="Maintenance message">
            <TextSetting
              name="maintenance_message"
              label="Shown while maintenance mode is on"
              value={textOf(settings.maintenance_message)}
              max={300}
              rows={2}
              save={save}
              after={say('maintenance_message')}
            />
          </Section>
          <Section
            title="Limits"
            note="The room pages show the day limits by themselves. The legal pages and the FAQ mention 5 and 30 days in their text: if you change those, publish the legal pages again with the new numbers."
          >
            <Panel className="grid gap-4 md:grid-cols-2">
              {NUMBERS.map(([key, label, low, high]) => (
                <NumberSetting
                  key={key}
                  label={label}
                  value={Number(settings[key])}
                  standard={Number(defaults[key])}
                  low={low}
                  high={high}
                  save={(v) => save(key, v)}
                  after={say(key)}
                />
              ))}
            </Panel>
          </Section>
          <Section
            title="Clean-up"
            note="Closes rooms nobody uses, deletes rooms closed long ago, old logs and unused ids. It runs by itself at night where pg_cron is switched on."
          >
            <Button
              onClick={() => {
                setCleaned('Working…');
                void api.call<{ rooms: number }>('admin_cleanup').then((res) => {
                  setCleaned(
                    res.ok ? `Done. ${fmt(res.rooms)} rooms were deleted.` : explain(res.reason),
                  );
                });
              }}
            >
              Run it now
            </Button>
            {cleaned ? (
              <span role="status" className="ml-3 text-sm text-text-muted">
                {cleaned}
              </span>
            ) : null}
          </Section>
          <Confirm
            question={question}
            onClose={() => {
              setQuestion(null);
            }}
          />
        </>
      )}
    </Wait>
  );
}

function NumberSetting({
  label,
  value,
  standard,
  low,
  high,
  save,
  after,
}: {
  label: string;
  value: number;
  standard: number;
  low: number;
  high: number;
  save: (v: number) => Promise<string | null>;
  after: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const n = Number(text);
  const valid = /^\d+$/u.test(text) && n >= low && n <= high;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void save(n);
      }}
    >
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={id}
          inputMode="numeric"
          value={text}
          aria-invalid={!valid}
          className={`${fieldClass} w-24`}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
        <Button type="submit" size="sm" disabled={!valid || n === value}>
          Save
        </Button>
      </div>
      <p className="mt-1 text-xs text-text-muted">
        {low} to {high}, standard {standard}
      </p>
      {after}
    </form>
  );
}

function TextSetting({
  name,
  label,
  value,
  max,
  rows,
  save,
  after,
  help,
}: {
  name: string;
  label: string;
  value: string;
  max: number;
  rows: number;
  save: (key: string, v: string) => Promise<string | null>;
  after: ReactNode;
  help?: string;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  return (
    <Panel>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        maxLength={max}
        value={text}
        className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text"
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      {help ? <p className="mb-2 text-xs text-text-muted">{help}</p> : null}
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={text === value} onClick={() => void save(name, text)}>
          Save
        </Button>
        {after}
      </div>
    </Panel>
  );
}

const TONES = [
  ['info', 'Normal'],
  ['warn', 'Important'],
] as const;

export function HomeContent({ api }: { api: AdminApi }) {
  const all = useAdminData<SettingsData>(api, 'admin_settings');
  const { save, say } = useSaver(api, all.reload);
  return (
    <Wait of={all}>
      {({ settings }) => {
        const b = settings.banner as { on: boolean; text: string; tone: 'info' | 'warn' };
        const ideas = (settings.prompt_ideas as string[] | undefined) ?? [];
        return (
          <>
            <Section
              title="Announcement"
              note="One line at the bottom of every page and room. People can close it."
            >
              <BannerForm banner={b} save={(v) => save('banner', v)} after={say('banner')} />
            </Section>
            <Section
              title="Prompt ideas"
              note="The cards in an empty session, one idea per line, up to 6. Leave it empty for the standard ones."
            >
              <IdeasForm
                ideas={ideas}
                save={(v) => save('prompt_ideas', v)}
                after={say('prompt_ideas')}
              />
            </Section>
            <Section title="Credit line">
              <TextSetting
                name="credit_line"
                label="At the bottom of the site"
                value={textOf(settings.credit_line)}
                max={300}
                rows={1}
                save={save}
                after={say('credit_line')}
                help="Leave it empty for “Made with ♥ by Shubh and Sidak”."
              />
            </Section>
            <Section title="About page">
              <TextSetting
                name="about"
                label="The page's text"
                value={textOf(settings.about)}
                max={20_000}
                rows={10}
                save={save}
                after={say('about')}
                help="Markdown: ## for headings, - for lists, **bold**, [links](/privacy). Leave it empty for the standard page."
              />
            </Section>
          </>
        );
      }}
    </Wait>
  );
}

function BannerForm({
  banner,
  save,
  after,
}: {
  banner: { on: boolean; text: string; tone: 'info' | 'warn' };
  save: (v: unknown) => Promise<string | null>;
  after: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState(banner.text);
  const [tone, setTone] = useState(banner.tone);
  return (
    <Panel>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Text {banner.on ? <Tag tone="on">Showing now</Tag> : <Tag>Not showing</Tag>}
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={300}
        value={text}
        className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text"
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Choice label="Look" value={tone} options={TONES} onChange={setTone} />
        <Button
          variant="primary"
          disabled={!text.trim()}
          onClick={() => void save({ on: true, text: text.trim(), tone })}
        >
          {banner.on ? 'Update' : 'Show it'}
        </Button>
        {banner.on ? (
          <Button onClick={() => void save({ on: false, text, tone })}>Take it down</Button>
        ) : null}
        {after}
      </div>
    </Panel>
  );
}

function IdeasForm({
  ideas,
  save,
  after,
}: {
  ideas: string[];
  save: (v: string[]) => Promise<string | null>;
  after: ReactNode;
}) {
  const [text, setText] = useState(ideas.join('\n'));
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const problem =
    lines.length > 6
      ? 'At most 6 ideas.'
      : lines.some((l) => l.length < 3 || l.length > 160)
        ? 'Each idea needs 3 to 160 letters.'
        : null;
  return (
    <Panel>
      <textarea
        aria-label="Prompt ideas, one per line"
        rows={6}
        value={text}
        className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text"
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      <div className="mt-1 flex items-center gap-3">
        <Button size="sm" disabled={problem !== null} onClick={() => void save(lines)}>
          Save
        </Button>
        {problem ? <span className="text-xs text-danger">{problem}</span> : after}
      </div>
    </Panel>
  );
}

interface LegalData {
  pages: { slug: string; title: string; body: string; version: number; updated_at: string }[];
  versions: { slug: string; version: number; title: string; body: string; saved_at: string }[];
}

export function LegalEditor({ api }: { api: AdminApi }) {
  const data = useAdminData<LegalData>(api, 'admin_legal');
  const [slug, setSlug] = useState('terms');
  const [note, setNote] = useState<string | null>(null);
  return (
    <Section
      title="Legal pages"
      note="Publishing saves a new version with today's date and builds the site again, which takes about two minutes. Older versions are kept."
      actions={
        data.data ? (
          <Choice
            label="Page"
            value={slug}
            options={data.data.pages.map((p) => [p.slug, p.title] as const)}
            onChange={(v) => {
              setSlug(v);
              setNote(null);
            }}
          />
        ) : null
      }
    >
      <Wait of={data}>
        {({ pages, versions }) => {
          const page = pages.find((p) => p.slug === slug);
          if (!page) return null;
          return (
            <>
              {note ? (
                <p role="status" className="mb-3 rounded-xl bg-accent-soft px-4 py-3 text-sm">
                  {note}
                </p>
              ) : null}
              <LegalForm
                key={`${slug}:${String(page.version)}`}
                page={page}
                versions={versions.filter((v) => v.slug === slug)}
                publish={async (title, body) => {
                  const res = await api.call<{ version: number }>('admin_save_legal', {
                    p_slug: slug,
                    p_title: title,
                    p_body: body,
                    p_version: page.version,
                  });
                  if (!res.ok) return explain(res.reason);
                  const built = await api.rebuild();
                  setNote(
                    built === 'started'
                      ? `Version ${String(res.version)} is saved and the site is being built again. It shows in about two minutes.`
                      : built === 'not-set-up'
                        ? `Version ${String(res.version)} is saved. It shows on the site after the next build: open Vercel and redeploy, or add the deploy hook (see docs/runbooks/admin.md) so this happens by itself.`
                        : `Version ${String(res.version)} is saved, but the new build could not be started. Redeploy the site in Vercel.`,
                  );
                  data.reload();
                  return null;
                }}
              />
            </>
          );
        }}
      </Wait>
    </Section>
  );
}

function LegalForm({
  page,
  versions,
  publish,
}: {
  page: LegalData['pages'][number];
  versions: LegalData['versions'];
  publish: (title: string, body: string) => Promise<string | null>;
}) {
  const ids = { title: useId(), body: useId() };
  const [title, setTitle] = useState(page.title);
  const [body, setBody] = useState(page.body);
  const [question, setQuestion] = useState<Question | null>(null);
  const changed = title !== page.title || body !== page.body;
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [changed]);
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor={ids.title} className="mb-1 block text-sm font-medium">
            Title
          </label>
          <input
            id={ids.title}
            value={title}
            maxLength={80}
            className={`${fieldClass} w-full`}
            onChange={(e) => {
              setTitle(e.target.value);
            }}
          />
          <label htmlFor={ids.body} className="mt-3 mb-1 block text-sm font-medium">
            Text (Markdown)
          </label>
          <textarea
            id={ids.body}
            value={body}
            rows={24}
            maxLength={100_000}
            className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 font-mono text-[13px] leading-relaxed text-text"
            onChange={(e) => {
              setBody(e.target.value);
            }}
          />
        </div>
        <div>
          <p className="mb-1 text-sm font-medium">Preview</p>
          <div
            className="max-h-[640px] overflow-y-auto rounded-2xl border border-border bg-surface p-5"
            tabIndex={0}
            role="region"
            aria-label="Preview"
          >
            <h3 className="mb-4 font-display text-2xl font-bold">{title}</h3>
            <LegalMarkdown text={body} />
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          disabled={!changed || !title.trim() || !body.trim()}
          onClick={() => {
            setQuestion({
              title: `Publish version ${String(page.version + 1)}?`,
              text: 'Everyone sees this text. If the change matters to people (what is stored, who sees it), tell them with an announcement too.',
              action: 'Publish',
              run: () => publish(title, body),
            });
          }}
        >
          Publish
        </Button>
        <Button
          disabled={!changed}
          onClick={() => {
            setTitle(page.title);
            setBody(page.body);
          }}
        >
          Undo changes
        </Button>
        <span className="text-sm text-text-muted">
          Version {page.version}, {when(page.updated_at)}
        </span>
      </div>
      <h3 className="mt-6 mb-2 text-sm font-semibold">Versions</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {versions.map((v) => (
          <li key={v.version} className="flex items-center gap-3">
            <span>
              Version {v.version} · {when(v.saved_at)}
            </span>
            {v.version === page.version ? (
              <Tag tone="on">On the site</Tag>
            ) : (
              <button
                type="button"
                className="min-h-6 underline"
                onClick={() => {
                  setTitle(v.title);
                  setBody(v.body);
                }}
              >
                Load into the editor
              </button>
            )}
          </li>
        ))}
      </ul>
      <Confirm
        question={question}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </>
  );
}
