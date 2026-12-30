import { Button } from '@promptalong/ui';
import { useState } from 'react';
import { useAdminData, type AdminApi } from './api';
import { bytes, day, downloadCsv, fmt, seconds } from './format';
import { Choice, DayChart, Meter, Panel, Section, Stat, Table, Wait } from './ui';

interface Day {
  day: string;
  sends: number;
  rooms: number;
  joins: number;
  new_people: number;
  peak_people: number;
  calls: number;
}
interface OverviewData {
  now: Record<string, number>;
  storage: { database_bytes: number; rooms_bytes: number; sessions_bytes: number };
  cleanup: boolean;
  days: Day[];
}
interface Model {
  provider: string;
  model: string;
  answers: number;
  failed: number;
  input_tokens: number;
  output_tokens: number;
  first_ms: number | null;
  total_ms: number | null;
}
interface UsageData {
  models: Model[];
  days: { day: string; answers: number; failed: number; first_ms: number | null }[];
}

const RANGES = [
  ['7', '7 days'],
  ['30', '30 days'],
  ['90', '90 days'],
  ['365', '1 year'],
] as const;
type Range = (typeof RANGES)[number][0];

/** The free plan's limits (supabase.com/pricing). */
const FREE = { database: 500 * 1024 * 1024, people: 50_000, connections: 200 };

export function Overview({ api, go }: { api: AdminApi; go: (tab: string) => void }) {
  const [range, setRange] = useState<Range>('30');
  const o = useAdminData<OverviewData>(api, 'admin_overview', { p_days: Number(range) }, 30_000);
  return (
    <Wait of={o}>
      {({ now, storage, days, cleanup }) => {
        const n = (k: string) => now[k] ?? 0;
        const peak = Math.max(...days.map((d) => d.peak_people), n('people_now'));
        const waiting = [
          ['reports_open', 'Reports to look at', 'reports'],
          ['messages_open', 'Messages to answer', 'inbox'],
          ['errors_open', 'Kinds of errors', 'errors'],
        ] as const;
        return (
          <>
            <Section title="Right now">
              <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="People in rooms" value={fmt(n('people_now'))} />
                <Stat label="Rooms with people" value={fmt(n('rooms_open_now'))} />
                <Stat
                  label="Rooms open"
                  value={fmt(n('rooms_open'))}
                  note={`${fmt(n('rooms_total'))} kept, ${fmt(n('rooms_locked'))} locked`}
                />
                <Stat
                  label="People in 30 days"
                  value={fmt(n('devices_month'))}
                  note={`${fmt(n('sessions'))} sessions in all rooms`}
                />
              </dl>
            </Section>
            <Section title="Waiting for you">
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {waiting.map(([key, label, tab]) => (
                  <Stat
                    key={key}
                    label={label}
                    value={fmt(n(key))}
                    alert={n(key) > 0 && key !== 'errors_open'}
                    note={
                      <button
                        type="button"
                        className="min-h-6 underline"
                        onClick={() => {
                          go(tab);
                        }}
                      >
                        Open
                      </button>
                    }
                  />
                ))}
              </dl>
            </Section>
            <Section
              title="Over time"
              actions={
                <>
                  <Choice label="Show" value={range} options={RANGES} onChange={setRange} />
                  <Button
                    onClick={() => {
                      downloadCsv(
                        'promptalong-days.csv',
                        days.map((d) => ({ ...d })),
                      );
                    }}
                  >
                    Download CSV
                  </Button>
                </>
              }
            >
              <div className="grid gap-3 lg:grid-cols-2">
                <DayChart title="Prompts sent" days={days} value={(i) => days[i]?.sends ?? 0} />
                <DayChart title="New rooms" days={days} value={(i) => days[i]?.rooms ?? 0} />
                <DayChart title="New people" days={days} value={(i) => days[i]?.new_people ?? 0} />
                <DayChart
                  title="Most people at once"
                  days={days}
                  value={(i) => days[i]?.peak_people ?? 0}
                />
                <DayChart title="Joins" days={days} value={(i) => days[i]?.joins ?? 0} />
                <DayChart
                  title="Voice calls joined"
                  days={days}
                  value={(i) => days[i]?.calls ?? 0}
                />
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer py-2 text-sm font-medium">
                  The numbers as a table
                </summary>
                <Table
                  label="Numbers per day"
                  rows={[...days].reverse()}
                  rowKey={(d) => d.day}
                  empty=""
                  columns={[
                    { head: 'Day', cell: (d) => day(d.day) },
                    { head: 'Prompts', right: true, cell: (d) => fmt(d.sends) },
                    { head: 'Rooms', right: true, cell: (d) => fmt(d.rooms) },
                    { head: 'Joins', right: true, cell: (d) => fmt(d.joins) },
                    { head: 'New people', right: true, cell: (d) => fmt(d.new_people) },
                    { head: 'Most at once', right: true, cell: (d) => fmt(d.peak_people) },
                    { head: 'Calls', right: true, cell: (d) => fmt(d.calls) },
                  ]}
                />
              </details>
            </Section>
            <Section
              title="Free plan"
              note="How close the database service is to the limits of its free plan. Data transfer and Vercel's own limits are only visible in the Supabase and Vercel dashboards."
            >
              <Panel className="grid gap-5 lg:grid-cols-3">
                <Meter
                  label="Database size"
                  used={storage.database_bytes}
                  limit={FREE.database}
                  show={bytes}
                  note={`Rooms and sessions take ${bytes(storage.rooms_bytes + storage.sessions_bytes)} of it.`}
                />
                <Meter
                  label="People this month"
                  used={n('devices_month')}
                  limit={FREE.people}
                  show={fmt}
                  note="Counted by browser."
                />
                <Meter
                  label="Connected at once"
                  used={peak}
                  limit={FREE.connections}
                  show={fmt}
                  note="The busiest moment in the time shown above."
                />
              </Panel>
              <p className="mt-3 text-sm text-text-muted">
                {cleanup ? (
                  'Old rooms are cleaned up by themselves every night.'
                ) : (
                  <>
                    <b className="text-text">⚠ The nightly clean-up is not switched on.</b> Turn on
                    pg_cron in Supabase (Database, Extensions), or run it by hand under Switches and
                    limits.
                  </>
                )}
              </p>
            </Section>
          </>
        );
      }}
    </Wait>
  );
}

export function Models({ api }: { api: AdminApi }) {
  const [range, setRange] = useState<Range>('30');
  const u = useAdminData<UsageData>(api, 'admin_usage', { p_days: Number(range) }, 60_000);
  return (
    <Section
      title="Models and speed"
      note="Every finished answer counts once: which provider and model, how long until the first word, how many tokens. Models on someone's own server appear as “other”. No prompts, no answers."
      actions={<Choice label="Show" value={range} options={RANGES} onChange={setRange} />}
    >
      <Wait of={u}>
        {({ models, days }) => {
          const sum = (k: 'answers' | 'failed' | 'input_tokens' | 'output_tokens') =>
            models.reduce((a, m) => a + m[k], 0);
          const answers = sum('answers');
          const timed = models.filter((m) => m.first_ms !== null);
          const first =
            timed.reduce((a, m) => a + (m.first_ms ?? 0) * m.answers, 0) /
            Math.max(
              1,
              timed.reduce((a, m) => a + m.answers, 0),
            );
          return (
            <>
              <dl className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Answers" value={fmt(answers)} />
                <Stat
                  label="Time to the first word"
                  value={timed.length > 0 ? seconds(first) : '–'}
                  note="average"
                />
                <Stat
                  label="Failed"
                  value={answers > 0 ? `${((sum('failed') / answers) * 100).toFixed(1)}%` : '–'}
                  note={`${fmt(sum('failed'))} answers`}
                />
                <Stat
                  label="Tokens"
                  value={fmt(sum('input_tokens') + sum('output_tokens'))}
                  note={`${fmt(sum('output_tokens'))} written by models`}
                />
              </dl>
              {days.length > 1 ? (
                <div className="mb-3 grid gap-3 lg:grid-cols-2">
                  <DayChart title="Answers" days={days} value={(i) => days[i]?.answers ?? 0} />
                  <DayChart
                    title="Time to the first word"
                    days={days}
                    value={(i) => days[i]?.first_ms ?? 0}
                    show={seconds}
                  />
                </div>
              ) : null}
              <Table
                label="Answers per model"
                rows={models}
                rowKey={(m) => `${m.provider}/${m.model}`}
                empty="No answers in this time yet."
                columns={[
                  { head: 'Provider', cell: (m) => m.provider },
                  { head: 'Model', cell: (m) => <span className="break-all">{m.model}</span> },
                  { head: 'Answers', right: true, cell: (m) => fmt(m.answers) },
                  { head: 'Failed', right: true, cell: (m) => fmt(m.failed) },
                  { head: 'First word', right: true, cell: (m) => seconds(m.first_ms) },
                  { head: 'Whole answer', right: true, cell: (m) => seconds(m.total_ms) },
                  { head: 'Tokens in', right: true, cell: (m) => fmt(m.input_tokens) },
                  { head: 'Tokens out', right: true, cell: (m) => fmt(m.output_tokens) },
                ]}
              />
            </>
          );
        }}
      </Wait>
    </Section>
  );
}
