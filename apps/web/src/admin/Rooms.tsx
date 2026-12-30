import { Button } from '@promptalong/ui';
import { useDeferredValue, useState } from 'react';
import { DialogShell } from '../room/dialogs';
import { useAdminData, type AdminApi } from './api';
import { bytes, fieldClass, fmt, when, type Question } from './format';
import { banQuestion, deleteQuestion, roomQuestion } from './questions';
import { Choice, Confirm, Pages, Section, Table, Tag, Wait } from './ui';

interface RoomRow {
  id: string;
  name: string;
  locked: boolean;
  created_at: string;
  last_active_at: string;
  closed_at: string | null;
  closed_reason: string | null;
  here: number;
  people: number;
  sessions: number;
  bytes: number;
  reports: number;
}
interface RoomDetail {
  people: {
    uid: string;
    name: string;
    joined_at: string;
    last_seen_at: string;
    host: boolean;
    removed: boolean;
    banned: boolean;
    here: boolean;
  }[];
  sessions: { name: string; kind: string; created_at: string; people: number }[];
}
interface PersonRow {
  uid: string;
  name: string;
  rooms: number;
  hosting: number;
  removed_from: number;
  first_at: string;
  last_at: string;
  banned: boolean;
}
interface BanRow {
  uid: string;
  name: string | null;
  reason: string;
  until: string | null;
  created_at: string;
}

const STATES = [
  ['all', 'All rooms'],
  ['live', 'With people now'],
  ['open', 'Open'],
  ['closed', 'Closed'],
  ['reported', 'Reported'],
] as const;

const danger = 'text-danger';

export function Rooms({ api }: { api: AdminApi }) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [state, setState] = useState<(typeof STATES)[number][0]>('all');
  const [offset, setOffset] = useState(0);
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState<RoomRow | null>(null);
  const rooms = useAdminData<{ total: number; rooms: RoomRow[] }>(
    api,
    'admin_rooms',
    { p_search: query, p_state: state, p_offset: offset },
    30_000,
  );
  return (
    <Section
      title="Rooms"
      note="Names, people, sizes and times. Room codes, prompts, answers, chat and files are not shown to anyone here, and the database refuses to hand them out."
      actions={
        <>
          <input
            type="search"
            aria-label="Find a room by name"
            placeholder="Find by name"
            value={search}
            className={fieldClass}
            onChange={(e) => {
              setSearch(e.target.value);
              setOffset(0);
            }}
          />
          <Choice
            label="Show"
            value={state}
            options={STATES}
            onChange={(v) => {
              setState(v);
              setOffset(0);
            }}
          />
        </>
      }
    >
      <Wait of={rooms}>
        {({ rooms: rows, total }) => (
          <>
            <Table
              label="Rooms"
              rows={rows}
              rowKey={(r) => r.id}
              empty="No rooms here."
              columns={[
                {
                  head: 'Room',
                  cell: (r) => (
                    <button
                      type="button"
                      className="min-h-6 text-left font-medium underline"
                      onClick={() => {
                        setOpen(r);
                      }}
                    >
                      {r.name}
                    </button>
                  ),
                },
                {
                  head: 'State',
                  cell: (r) => (
                    <span className="flex flex-wrap gap-1">
                      {r.closed_at ? (
                        <Tag>{r.closed_reason === 'idle' ? 'Closed, unused' : 'Ended'}</Tag>
                      ) : r.here > 0 ? (
                        <Tag tone="on">{fmt(r.here)} here now</Tag>
                      ) : (
                        <Tag>Open</Tag>
                      )}
                      {r.locked ? <Tag>Locked</Tag> : null}
                      {r.reports > 0 ? <Tag tone="warn">⚠ {fmt(r.reports)} reports</Tag> : null}
                    </span>
                  ),
                },
                { head: 'People', right: true, cell: (r) => fmt(r.people) },
                { head: 'Sessions', right: true, cell: (r) => fmt(r.sessions) },
                { head: 'Size', right: true, cell: (r) => bytes(r.bytes) },
                { head: 'Started', cell: (r) => when(r.created_at) },
                { head: 'Last used', cell: (r) => when(r.last_active_at) },
                {
                  head: 'Actions',
                  cell: (r) => (
                    <span className="flex gap-3">
                      {r.closed_at ? null : (
                        <button
                          type="button"
                          className="min-h-6 underline"
                          onClick={() => {
                            setQuestion(roomQuestion(api, 'close', r, rooms.reload));
                          }}
                        >
                          Close
                        </button>
                      )}
                      <button
                        type="button"
                        className={`min-h-6 underline ${danger}`}
                        onClick={() => {
                          setQuestion(roomQuestion(api, 'delete', r, rooms.reload));
                        }}
                      >
                        Delete
                      </button>
                    </span>
                  ),
                },
              ]}
            />
            <Pages offset={offset} total={total} onChange={setOffset} />
          </>
        )}
      </Wait>
      <Confirm
        question={question}
        onClose={() => {
          setQuestion(null);
        }}
      />
      <DialogShell
        open={open !== null}
        onOpenChange={(o) => {
          if (!o) setOpen(null);
        }}
        title={open?.name ?? ''}
        wide
      >
        {open ? (
          <Detail
            api={api}
            room={open}
            onBan={(person) => {
              setOpen(null);
              setQuestion(banQuestion(api, person, 30, `Room “${open.name}”`, rooms.reload));
            }}
          />
        ) : null}
      </DialogShell>
    </Section>
  );
}

function Detail({
  api,
  room,
  onBan,
}: {
  api: AdminApi;
  room: RoomRow;
  onBan: (person: { uid: string; name: string }) => void;
}) {
  const detail = useAdminData<RoomDetail>(api, 'admin_room', { p_room: room.id });
  return (
    <Wait of={detail}>
      {(d) => (
        <div className="flex flex-col gap-5 text-sm">
          <div>
            <h3 className="mb-2 font-semibold">People</h3>
            <ul className="flex flex-col gap-2">
              {d.people.map((p) => (
                <li key={p.uid} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{p.name}</span>
                  {p.host ? <Tag tone="on">Host</Tag> : null}
                  {p.here ? <Tag>Here now</Tag> : null}
                  {p.removed ? <Tag>Removed by the host</Tag> : null}
                  {p.banned ? <Tag tone="warn">Blocked</Tag> : null}
                  <span className="flex-1 text-text-muted">last seen {when(p.last_seen_at)}</span>
                  {p.banned ? null : (
                    <Button
                      size="sm"
                      onClick={() => {
                        onBan(p);
                      }}
                    >
                      Block 30 days
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Sessions</h3>
            <ul className="flex flex-col gap-1">
              {d.sessions.map((s, i) => (
                <li key={i}>
                  {s.name}{' '}
                  <span className="text-text-muted">
                    · {s.kind === 'chat' ? 'group chat' : 'shared prompt'} · {fmt(s.people)} people
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-text-muted">What was written in the room is not shown to admins.</p>
        </div>
      )}
    </Wait>
  );
}

const LENGTHS = [
  ['1', '1 day'],
  ['7', '7 days'],
  ['30', '30 days'],
  ['365', '1 year'],
  ['0', 'Until I lift it'],
] as const;

export function People({ api }: { api: AdminApi }) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [offset, setOffset] = useState(0);
  const [length, setLength] = useState<(typeof LENGTHS)[number][0]>('30');
  const [question, setQuestion] = useState<Question | null>(null);
  const people = useAdminData<{ total: number; people: PersonRow[]; bans: BanRow[] }>(
    api,
    'admin_people',
    { p_search: query, p_offset: offset },
  );
  const unban = (uid: string) => {
    void api.call('admin_unban', { p_uid: uid }).then(people.reload);
  };
  return (
    <>
      <Section
        title="People"
        note="There are no accounts: each browser has an id, and the name its owner picked last. A person with two browsers is two rows."
        actions={
          <>
            <input
              type="search"
              aria-label="Find a person by name or id"
              placeholder="Name or id"
              value={search}
              className={fieldClass}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
            <Choice label="Block for" value={length} options={LENGTHS} onChange={setLength} />
          </>
        }
      >
        <Wait of={people}>
          {(data) => (
            <>
              <Table
                label="People"
                rows={data.people}
                rowKey={(p) => p.uid}
                empty="Nobody here."
                columns={[
                  {
                    head: 'Name',
                    cell: (p) => (
                      <>
                        <span className="font-medium">{p.name}</span>{' '}
                        {p.banned ? <Tag tone="warn">Blocked</Tag> : null}
                        <span className="block font-mono text-xs text-text-muted">{p.uid}</span>
                      </>
                    ),
                  },
                  { head: 'Rooms', right: true, cell: (p) => fmt(p.rooms) },
                  { head: 'Hosting', right: true, cell: (p) => fmt(p.hosting) },
                  { head: 'Removed from', right: true, cell: (p) => fmt(p.removed_from) },
                  { head: 'First seen', cell: (p) => when(p.first_at) },
                  { head: 'Last seen', cell: (p) => when(p.last_at) },
                  {
                    head: 'Actions',
                    cell: (p) => (
                      <span className="flex gap-3">
                        <button
                          type="button"
                          className="min-h-6 underline"
                          onClick={() => {
                            if (p.banned) unban(p.uid);
                            else {
                              setQuestion(
                                banQuestion(
                                  api,
                                  p,
                                  length === '0' ? null : Number(length),
                                  '',
                                  people.reload,
                                ),
                              );
                            }
                          }}
                        >
                          {p.banned ? 'Lift block' : 'Block'}
                        </button>
                        <button
                          type="button"
                          className={`min-h-6 underline ${danger}`}
                          onClick={() => {
                            setQuestion(deleteQuestion(api, p.uid, p.name, people.reload));
                          }}
                        >
                          Delete data
                        </button>
                      </span>
                    ),
                  },
                ]}
              />
              <Pages offset={offset} total={data.total} onChange={setOffset} />
            </>
          )}
        </Wait>
      </Section>
      <Section title="Blocked">
        <Wait of={people}>
          {(data) => (
            <Table
              label="Blocked people"
              rows={data.bans}
              rowKey={(b) => b.uid}
              empty="Nobody is blocked."
              columns={[
                { head: 'Name', cell: (b) => b.name ?? 'Unknown' },
                { head: 'Why', cell: (b) => b.reason || '–' },
                { head: 'Since', cell: (b) => when(b.created_at) },
                { head: 'Until', cell: (b) => (b.until ? when(b.until) : 'You lift it') },
                {
                  head: 'Actions',
                  cell: (b) => (
                    <button
                      type="button"
                      className="min-h-6 underline"
                      onClick={() => {
                        unban(b.uid);
                      }}
                    >
                      Lift block
                    </button>
                  ),
                },
              ]}
            />
          )}
        </Wait>
      </Section>
      <Confirm
        question={question}
        onClose={() => {
          setQuestion(null);
        }}
      />
    </>
  );
}
