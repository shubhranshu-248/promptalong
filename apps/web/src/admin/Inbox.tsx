import { Button } from '@promptalong/ui';
import { useState } from 'react';
import { useAdminData, type AdminApi } from './api';
import { banQuestion, deleteQuestion, roomQuestion } from './questions';
import { fmt, when, type Question } from './format';
import { Choice, Confirm, Panel, Section, Table, Tag, Wait } from './ui';

const OPEN = [
  ['open', 'To do'],
  ['done', 'Done'],
  ['all', 'All'],
] as const;
type Filter = (typeof OPEN)[number][0];

const CATEGORY: Record<string, string> = {
  abuse: 'Harassment or threats',
  sexual: 'Sexual content',
  illegal: 'Something illegal',
  spam: 'Spam or a scam',
  privacy: 'Private data shared',
  other: 'Something else',
};

const Empty = ({ text }: { text: string }) => (
  <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
    {text}
  </p>
);

interface Report {
  id: string;
  room_id: string | null;
  room_name: string;
  reported_uid: string | null;
  reported_name: string;
  category: string;
  message: string;
  status: string;
  created_at: string;
  room_exists: boolean;
  room_closed: boolean | null;
  banned: boolean;
}

export function Reports({ api }: { api: AdminApi }) {
  const [filter, setFilter] = useState<Filter>('open');
  const [question, setQuestion] = useState<Question | null>(null);
  const list = useAdminData<{ reports: Report[] }>(
    api,
    'admin_reports',
    { p_status: filter },
    60_000,
  );
  const handle = (id: string, status: string) => {
    void api.call('admin_handle_report', { p_id: id, p_status: status }).then(list.reload);
  };
  return (
    <Section
      title="Reports"
      note="Sent by people in a room. You see what they wrote and the names, never the room's content: decide from the report, or ask the person who runs the room."
      actions={<Choice label="Show" value={filter} options={OPEN} onChange={setFilter} />}
    >
      <Wait of={list}>
        {({ reports }) =>
          reports.length === 0 ? (
            <Empty text="No reports here." />
          ) : (
            <ul className="flex flex-col gap-3">
              {reports.map((r) => (
                <li key={r.id}>
                  <Panel>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Tag tone={r.status === 'open' ? 'warn' : 'plain'}>
                        {CATEGORY[r.category] ?? r.category}
                      </Tag>
                      <b>{r.reported_name || 'The whole room'}</b>
                      <span className="text-text-muted">
                        in “{r.room_name}” · {when(r.created_at)}
                      </span>
                      {r.status === 'open' ? null : (
                        <Tag>{r.status === 'resolved' ? 'Handled' : 'Dismissed'}</Tag>
                      )}
                    </div>
                    <p className="mt-2 text-sm break-words whitespace-pre-wrap">
                      {r.message || <span className="text-text-muted">No description.</span>}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {r.room_id && r.room_exists && !r.room_closed ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setQuestion(
                              roomQuestion(
                                api,
                                'close',
                                { id: r.room_id ?? '', name: r.room_name },
                                list.reload,
                              ),
                            );
                          }}
                        >
                          Close room
                        </Button>
                      ) : null}
                      {r.room_id && r.room_exists ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setQuestion(
                              roomQuestion(
                                api,
                                'delete',
                                { id: r.room_id ?? '', name: r.room_name },
                                list.reload,
                              ),
                            );
                          }}
                        >
                          Delete room
                        </Button>
                      ) : null}
                      {r.reported_uid && !r.banned ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            setQuestion(
                              banQuestion(
                                api,
                                { uid: r.reported_uid ?? '', name: r.reported_name },
                                30,
                                `Report: ${CATEGORY[r.category] ?? r.category}`,
                                list.reload,
                              ),
                            );
                          }}
                        >
                          Block {r.reported_name} for 30 days
                        </Button>
                      ) : null}
                      {r.banned ? <Tag tone="warn">Blocked</Tag> : null}
                      <span className="flex-1" />
                      {r.status === 'open' ? (
                        <>
                          <Button
                            size="sm"
                            onClick={() => {
                              handle(r.id, 'dismissed');
                            }}
                          >
                            Dismiss
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              handle(r.id, 'resolved');
                            }}
                          >
                            Mark handled
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => {
                            handle(r.id, 'open');
                          }}
                        >
                          Open again
                        </Button>
                      )}
                    </div>
                  </Panel>
                </li>
              ))}
            </ul>
          )
        }
      </Wait>
      <Confirm
        question={question}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </Section>
  );
}

interface Message {
  id: string;
  uid: string | null;
  kind: string;
  name: string;
  email: string;
  message: string;
  status: string;
  created_at: string;
}
const KIND: Record<string, string> = {
  contact: 'Question or idea',
  grievance: 'Grievance',
  deletion: 'Delete my data',
};

export function Inbox({ api }: { api: AdminApi }) {
  const [filter, setFilter] = useState<Filter>('open');
  const [question, setQuestion] = useState<Question | null>(null);
  const list = useAdminData<{ messages: Message[] }>(
    api,
    'admin_messages',
    { p_status: filter },
    60_000,
  );
  return (
    <Section
      title="Inbox"
      note="From the Contact page. The page promises an answer within 30 days, grievances included."
      actions={<Choice label="Show" value={filter} options={OPEN} onChange={setFilter} />}
    >
      <Wait of={list}>
        {({ messages }) =>
          messages.length === 0 ? (
            <Empty text="No messages here." />
          ) : (
            <ul className="flex flex-col gap-3">
              {messages.map((m) => {
                const age = Math.floor((Date.now() - Date.parse(m.created_at)) / 86_400_000);
                return (
                  <li key={m.id}>
                    <Panel>
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Tag tone={m.kind === 'contact' ? 'plain' : 'warn'}>
                          {KIND[m.kind] ?? m.kind}
                        </Tag>
                        <b>{m.name}</b>
                        <span className="text-text-muted">{m.email}</span>
                        <span className="text-text-muted">· {when(m.created_at)}</span>
                        {m.status === 'open' && age >= 20 ? (
                          <Tag tone="warn">⚠ {fmt(age)} days old</Tag>
                        ) : null}
                      </div>
                      <p className="mt-2 text-sm break-words whitespace-pre-wrap">{m.message}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <a
                          href={`mailto:${encodeURIComponent(m.email).replace('%40', '@')}?subject=${encodeURIComponent('Your message to PromptAlong')}`}
                          className="inline-flex h-10 items-center rounded-md border border-border-strong px-2.5 text-xs font-semibold"
                        >
                          Reply by e-mail
                        </a>
                        {m.uid ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setQuestion(deleteQuestion(api, m.uid ?? '', m.name, list.reload));
                            }}
                          >
                            Delete this browser&apos;s data
                          </Button>
                        ) : null}
                        <span className="flex-1" />
                        <Button
                          size="sm"
                          variant={m.status === 'open' ? 'primary' : 'default'}
                          onClick={() => {
                            void api
                              .call('admin_handle_message', {
                                p_id: m.id,
                                p_status: m.status === 'open' ? 'resolved' : 'open',
                              })
                              .then(list.reload);
                          }}
                        >
                          {m.status === 'open' ? 'Mark done' : 'Open again'}
                        </Button>
                      </div>
                    </Panel>
                  </li>
                );
              })}
            </ul>
          )
        }
      </Wait>
      <Confirm
        question={question}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </Section>
  );
}

interface AppError {
  id: string;
  message: string;
  place: string;
  browser: string;
  count: number;
  first_at: string;
  last_at: string;
  status: string;
}

export function Errors({ api }: { api: AdminApi }) {
  const [filter, setFilter] = useState<Filter>('open');
  const list = useAdminData<{ errors: AppError[] }>(
    api,
    'admin_errors',
    { p_status: filter },
    60_000,
  );
  return (
    <Section
      title="Errors"
      note="Errors in people's browsers, the same one counted together. Anything that could be content is taken out before it is sent. One you mark as fixed comes back if it happens again."
      actions={<Choice label="Show" value={filter} options={OPEN} onChange={setFilter} />}
    >
      <Wait of={list}>
        {({ errors }) => (
          <Table
            label="Errors"
            rows={errors}
            rowKey={(e) => e.id}
            empty="No errors here."
            columns={[
              {
                head: 'Error',
                cell: (e) => (
                  <>
                    <span className="break-words">{e.message}</span>
                    <span className="block font-mono text-xs break-all text-text-muted">
                      {e.place}
                    </span>
                  </>
                ),
              },
              { head: 'Times', right: true, cell: (e) => fmt(e.count) },
              { head: 'Browser', cell: (e) => e.browser },
              { head: 'First', cell: (e) => when(e.first_at) },
              { head: 'Last', cell: (e) => when(e.last_at) },
              {
                head: 'Actions',
                cell: (e) => (
                  <button
                    type="button"
                    className="min-h-6 underline"
                    onClick={() => {
                      void api
                        .call('admin_handle_error', {
                          p_id: e.id,
                          p_status: e.status === 'open' ? 'resolved' : 'open',
                        })
                        .then(list.reload);
                    }}
                  >
                    {e.status === 'open' ? 'Mark fixed' : 'Open again'}
                  </button>
                ),
              },
            ]}
          />
        )}
      </Wait>
    </Section>
  );
}

interface Entry {
  id: number;
  at: string;
  action: string;
  target: string;
  details: Record<string, unknown>;
}
const ACTION: Record<string, string> = {
  close_room: 'Closed a room',
  delete_room: 'Deleted a room',
  ban: 'Blocked a person',
  unban: 'Lifted a block',
  delete_person: 'Deleted a person’s data',
  report_resolved: 'Handled a report',
  report_dismissed: 'Dismissed a report',
  report_open: 'Opened a report again',
  message_resolved: 'Answered a message',
  message_open: 'Opened a message again',
  setting: 'Changed a setting',
  legal: 'Published a legal page',
  cleanup: 'Ran the clean-up',
};

export function History({ api }: { api: AdminApi }) {
  const list = useAdminData<{ entries: Entry[] }>(api, 'admin_history', { p_offset: 0 });
  return (
    <Section title="History" note="The last 100 things done in this panel. Kept for two years.">
      <Wait of={list}>
        {({ entries }) => (
          <Table
            label="History"
            rows={entries}
            rowKey={(e) => String(e.id)}
            empty="Nothing yet."
            columns={[
              { head: 'When', cell: (e) => when(e.at) },
              { head: 'What', cell: (e) => ACTION[e.action] ?? e.action },
              {
                head: 'Which',
                cell: (e) => (
                  <span className="break-all">
                    {typeof e.details.name === 'string' ? e.details.name : e.target || '–'}
                  </span>
                ),
              },
              {
                head: 'Details',
                cell: (e) => {
                  const text = Object.entries(e.details)
                    .filter(([k]) => k !== 'name')
                    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
                    .join(', ');
                  return <span className="break-words text-text-muted">{text.slice(0, 160)}</span>;
                },
              },
            ]}
          />
        )}
      </Wait>
    </Section>
  );
}
