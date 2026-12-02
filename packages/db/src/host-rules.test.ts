import { TestDb, type Json } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.close();
});

const reason = (res: Json) => (res.ok === true ? 'ok' : String(res.reason));
interface Session {
  id: string;
  name: string;
  is_default: boolean;
  kind: string;
  members: string[];
}
const sessionsOf = (res: Json) => (res.sessions ?? []) as Session[];
const roomOf = (res: Json) => res.room as Record<string, unknown>;

async function roomWith(others: number, name = 'Water project') {
  const host = await db.user();
  const room = await db.room(host, name);
  const people: string[] = [];
  for (let i = 0; i < others; i++) {
    const p = await db.user();
    expect(reason(await db.call(p, 'join_room', room.code, `P${String(i + 1)}`))).toBe('ok');
    // join order is by time: keep it clear
    await db.admin(
      `update public.room_members set joined_at = now() + make_interval(secs => $2) where uid = $1`,
      [p, i + 1],
    );
    people.push(p);
  }
  return { host, room, people };
}

const hostOf = async (room: string) =>
  (
    await db.admin<{ host_uid: string; auto_host_from: string | null }>(
      'select host_uid, auto_host_from from public.rooms where id = $1',
      [room],
    )
  )[0];

const away = (uid: string, room: string, seconds: number) =>
  db.admin(
    `update public.room_members set last_seen_at = now() - make_interval(secs => $3)
     where uid = $1 and room_id = $2`,
    [uid, room, seconds],
  );

describe('default sessions', () => {
  it('General cannot be renamed; the room session can; their members never change', async () => {
    const { host, room, people } = await roomWith(1);
    const [general, own] = sessionsOf(await db.call(host, 'list_sessions', room.id));
    expect(general?.kind).toBe('chat');
    expect(own?.kind).toBe('prompt');
    expect(reason(await db.call(host, 'update_session', general?.id, 'Chat', null))).toBe(
      'invalid',
    );
    expect(await db.call(host, 'update_session', own?.id, 'Pitch work', null)).toMatchObject({
      ok: true,
      session: { name: 'Pitch work', kind: 'prompt' },
    });
    for (const s of [general, own]) {
      expect(reason(await db.call(host, 'update_session', s?.id, null, [host]))).toBe('invalid');
    }
    expect(people).toHaveLength(1);
  });

  it('extra sessions are prompt sessions, private to their people', async () => {
    const { host, room, people } = await roomWith(2);
    const [a, b] = people as [string, string];
    const res = await db.call(host, 'create_session', room.id, 'Design', [a]);
    expect(res).toMatchObject({ ok: true, session: { kind: 'prompt', is_default: false } });
    const names = sessionsOf(await db.call(b, 'list_sessions', room.id)).map((s) => s.name);
    expect(names).toEqual(['General', 'Water project']);
  });
});

describe('host rules', () => {
  it('host away 60 s: the second person who joined becomes host, at their heartbeat', async () => {
    const { host, room, people } = await roomWith(2);
    const [a, b] = people as [string, string];
    await away(host, room.id, 30);
    expect(roomOf(await db.call(a, 'touch_room', room.id)).host_uid).toBe(host);
    await away(host, room.id, 61);
    // only the earliest-joined person still here may take it
    expect(roomOf(await db.call(b, 'touch_room', room.id)).host_uid).toBe(host);
    expect(await db.call(a, 'touch_room', room.id)).toMatchObject({
      ok: true,
      room: { host_uid: a, auto_host_from: host },
    });
    // the new host can do host things
    expect(reason(await db.call(a, 'set_room_locked', room.id, true))).toBe('ok');
    expect(reason(await db.call(host, 'set_room_locked', room.id, false))).toBe('not_host');
  });

  it('when the second person is away too, the next one still here takes it', async () => {
    const { host, room, people } = await roomWith(2);
    const [a, b] = people as [string, string];
    await away(host, room.id, 120);
    await away(a, room.id, 120);
    expect(roomOf(await db.call(b, 'touch_room', room.id)).host_uid).toBe(b);
  });

  it('the host who dropped out gets host back when they return (heartbeat or join)', async () => {
    const { host, room, people } = await roomWith(2);
    const [a] = people as [string];
    await away(host, room.id, 61);
    await db.call(a, 'touch_room', room.id);
    expect(await hostOf(room.id)).toEqual({ host_uid: a, auto_host_from: host });
    // the new host drops out too: the original host is still the one who gets it back
    await away(a, room.id, 61);
    await db.admin('update public.room_members set last_seen_at = now() where uid = $1', [
      people[1],
    ]);
    await db.call(people[1], 'touch_room', room.id);
    expect(await hostOf(room.id)).toEqual({ host_uid: people[1], auto_host_from: host });
    expect(await db.call(host, 'join_room', room.code, 'Host')).toMatchObject({
      ok: true,
      room: { host_uid: host, auto_host_from: null },
    });
  });

  it('a hand-over by the host is final', async () => {
    const { host, room, people } = await roomWith(2);
    const [a, b] = people as [string, string];
    await away(host, room.id, 61);
    await db.call(a, 'touch_room', room.id);
    expect(reason(await db.call(a, 'transfer_host', room.id, b))).toBe('ok');
    expect(await hostOf(room.id)).toEqual({ host_uid: b, auto_host_from: null });
    await db.call(host, 'touch_room', room.id);
    expect((await hostOf(room.id))?.host_uid).toBe(b);
    // the host cannot hand over to themselves or to someone who left
    expect(reason(await db.call(b, 'transfer_host', room.id, b))).toBe('not_member');
    await db.call(a, 'leave_room', room.id);
    expect(reason(await db.call(b, 'transfer_host', room.id, a))).toBe('not_member');
  });

  it('a locked room refuses new people; people who were in it come back', async () => {
    const { host, room, people } = await roomWith(1);
    const [a] = people as [string];
    await db.call(host, 'set_room_locked', room.id, true);
    await db.call(a, 'leave_room', room.id);
    expect(reason(await db.call(await db.user(), 'join_room', room.code, 'New'))).toBe('locked');
    expect(reason(await db.call(a, 'join_room', room.code, 'P1'))).toBe('ok');
  });
});

describe('ending a room', () => {
  it('only the host ends it; then it is read-only and nobody new can join', async () => {
    const { host, room, people } = await roomWith(1);
    const [a] = people as [string];
    const [general, own] = sessionsOf(await db.call(host, 'list_sessions', room.id));
    await db.call(a, 'save_session_snapshot', own?.id, 'AQID');
    expect(reason(await db.call(a, 'end_room', room.id))).toBe('not_host');
    expect(await db.call(host, 'end_room', room.id)).toMatchObject({
      ok: true,
      room: { closed_reason: 'ended' },
    });
    expect(roomOf(await db.call(host, 'end_room', room.id)).closed_reason).toBe('ended');

    // writes are refused
    expect(reason(await db.call(a, 'save_snapshot', room.id, 'AQID'))).toBe('closed');
    expect(reason(await db.call(a, 'save_session_snapshot', general?.id, 'AQID'))).toBe('closed');
    expect(reason(await db.call(host, 'create_session', room.id, 'X', [host]))).toBe('closed');
    expect(reason(await db.call(host, 'update_session', own?.id, 'Y', null))).toBe('closed');
    expect(reason(await db.call(host, 'set_room_locked', room.id, true))).toBe('closed');
    // nobody new; people who were in it can still open and read it
    expect(await db.call(await db.user(), 'join_room', room.code, 'New')).toMatchObject({
      ok: false,
      reason: 'ended',
      name: 'Water project',
    });
    expect(await db.call(a, 'join_room', room.code, 'P1')).toMatchObject({
      ok: true,
      room: { closed_reason: 'ended' },
    });
    expect(await db.call(a, 'load_session_snapshot', own?.id)).toMatchObject({
      ok: true,
      state: 'AQID',
    });
    // its live channels: people may still receive, nobody sends
    const topic = `room:${room.id}`;
    expect(await db.as(a, 'select public.can_use_room_topic($1) as ok', [topic])).toEqual([
      { ok: true },
    ]);
    await expect(
      db.as(
        a,
        `insert into realtime.messages (topic, extension, payload) values ($1, 'broadcast', '{}')`,
        [topic],
        topic,
      ),
    ).rejects.toThrow(/row-level security/u);
    // nobody takes host in a closed room
    await away(host, room.id, 120);
    expect(roomOf(await db.call(a, 'touch_room', room.id)).host_uid).toBe(host);
  });

  it('a room unused for 5 days closes; 30 days after closing it is deleted', async () => {
    const { host, room, people } = await roomWith(1);
    const [a] = people as [string];
    await db.admin(
      `update public.rooms set last_active_at = now() - interval '6 days' where id = $1`,
      [room.id],
    );
    expect(reason(await db.call(await db.user(), 'join_room', room.code, 'New'))).toBe('ended');
    expect(await db.call(a, 'join_room', room.code, 'P1')).toMatchObject({
      ok: true,
      room: { closed_reason: 'idle' },
    });
    await db.admin('select public.delete_idle_rooms()');
    expect(await db.admin('select 1 from public.rooms where id = $1', [room.id])).toHaveLength(1);
    await db.admin(`update public.rooms set closed_at = now() - interval '31 days' where id = $1`, [
      room.id,
    ]);
    await db.admin('select public.delete_idle_rooms()');
    expect(await db.admin('select 1 from public.rooms where id = $1', [room.id])).toEqual([]);
    expect(host).not.toBe(a);
  });

  it('a room quiet for 4 days stays open; the join answer says when it was last used', async () => {
    const { room } = await roomWith(0);
    await db.admin(
      `update public.rooms set last_active_at = now() - interval '4 days 1 hour' where id = $1`,
      [room.id],
    );
    const res = await db.call(await db.user(), 'join_room', room.code, 'New');
    expect(res.ok).toBe(true);
    const lastActive = Date.parse(String(roomOf(res).last_active_at));
    expect(Date.now() - lastActive).toBeGreaterThan(4 * 24 * 3600 * 1000);
    // and the visit itself counts as use
    const now = await db.admin<{ recent: boolean }>(
      `select last_active_at > now() - interval '1 minute' as recent from public.rooms where id = $1`,
      [room.id],
    );
    expect(now).toEqual([{ recent: true }]);
  });

  it('the daily clean-up closes idle rooms it finds', async () => {
    const { room } = await roomWith(0);
    await db.admin(
      `update public.rooms set last_active_at = now() - interval '5 days 1 minute' where id = $1`,
      [room.id],
    );
    await db.admin('select public.delete_idle_rooms()');
    expect(
      await db.admin<{ closed_reason: string }>(
        'select closed_reason from public.rooms where id = $1',
        [room.id],
      ),
    ).toEqual([{ closed_reason: 'idle' }]);
  });
});

describe('older rooms', () => {
  it('their first session becomes the room session and a new General chat is added', async () => {
    const old = await TestDb.create({ before: '20261202090000' });
    try {
      const host = await old.user();
      const room = await old.room(host, 'Old room');
      const p = await old.user();
      await old.call(p, 'join_room', room.code, 'P');
      const [first] = sessionsOf(await old.call(host, 'list_sessions', room.id));
      await old.call(host, 'save_session_snapshot', first?.id, 'AQID');
      // the host had taken P out of the first session
      await old.call(host, 'update_session', first?.id, null, [host]);

      await old.migrateRest();

      const list = sessionsOf(await old.call(host, 'list_sessions', room.id));
      expect(list.map((s) => [s.name, s.kind, s.is_default])).toEqual([
        ['General', 'chat', true],
        ['Old room', 'prompt', true],
      ]);
      // the conversation stayed with the room session
      expect(list[1]?.id).toBe(first?.id);
      expect(await old.call(host, 'load_session_snapshot', first?.id)).toMatchObject({
        state: 'AQID',
      });
      // everyone is in both
      for (const s of list) expect(new Set(s.members)).toEqual(new Set([host, p]));
    } finally {
      await old.close();
    }
  });
});
