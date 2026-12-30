import { TestDb, type Json } from './harness';

let db: TestDb;
let boss: string;
beforeAll(async () => {
  db = await TestDb.create();
  const rows = await db.admin<{ id: string }>(
    'insert into auth.users (is_anonymous) values (false) returning id',
  );
  boss = rows[0]?.id ?? '';
  await db.admin('insert into public.admins (uid) values ($1)', [boss]);
});
afterAll(async () => {
  await db.close();
});

const reason = (res: Json) => (res.ok === true ? 'ok' : String(res.reason));
const set = async (key: string, value: unknown) =>
  reason(await db.call(boss, 'admin_save_setting', key, JSON.stringify(value)));

describe('who is an admin', () => {
  it('every admin function refuses everyone else, and nobody can add themselves', async () => {
    const u = await db.user();
    const none = 'null::uuid';
    for (const call of [
      'admin_me()',
      'admin_overview()',
      'admin_usage()',
      'admin_rooms()',
      `admin_room(${none})`,
      `admin_close_room(${none})`,
      `admin_delete_room(${none})`,
      'admin_people()',
      `admin_ban(${none}, '')`,
      `admin_unban(${none})`,
      `admin_delete_person(${none})`,
      'admin_reports()',
      `admin_handle_report(${none}, 'open')`,
      'admin_messages()',
      `admin_handle_message(${none}, 'open')`,
      'admin_errors()',
      `admin_handle_error('x', 'open')`,
      'admin_settings()',
      `admin_save_setting('maintenance', 'true')`,
      'admin_legal()',
      `admin_save_legal('terms', 'x', 'x', 1)`,
      'admin_history()',
      'admin_cleanup()',
    ]) {
      const rows = await db.as<{ r: Json }>(u, `select public.${call} as r`);
      expect(rows[0]?.r, call).toEqual({ ok: false, reason: 'not_admin' });
      await expect(db.as(null, `select public.${call}`), call).rejects.toThrow(
        /permission denied/u,
      );
    }
    // the list above is complete
    const all = await db.admin<{ n: number }>(
      `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'admin\\_%' and p.proname <> 'admin_note'`,
    );
    expect(all[0]?.n).toBe(23);
    await expect(db.as(u, 'insert into public.admins (uid) values (auth.uid())')).rejects.toThrow(
      /permission denied/u,
    );
    await expect(db.as(u, `select public.admin_note('x', 'y')`)).rejects.toThrow(
      /permission denied/u,
    );
    expect(reason(await db.call(boss, 'admin_me'))).toBe('ok');
  });

  it('an anonymous id is never an admin, even when listed', async () => {
    const u = await db.user();
    await db.admin('insert into public.admins (uid) values ($1)', [u]);
    expect(reason(await db.call(u, 'admin_me'))).toBe('not_admin');
    await db.admin('delete from public.admins where uid = $1', [u]);
  });

  it('with two-step sign-in set up, the password alone is refused', async () => {
    await db.admin(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [
      boss,
    ]);
    expect(reason(await db.call(boss, 'admin_me'))).toBe('not_admin');
    db.aal = 'aal2';
    expect(reason(await db.call(boss, 'admin_me'))).toBe('ok');
    db.aal = 'aal1';
    await db.admin('delete from auth.mfa_factors where user_id = $1', [boss]);
  });

  it('no admin table can be read directly', async () => {
    for (const t of [
      'admins',
      'app_settings',
      'device_bans',
      'reports',
      'client_errors',
      'usage_daily',
      'admin_log',
    ]) {
      await expect(db.as(boss, `select * from public.${t}`), t).rejects.toThrow(
        /permission denied/u,
      );
    }
    for (const f of ['create_room_inner', 'join_room_inner', 'touch_room_inner']) {
      const arg =
        f === 'touch_room_inner' ? 'null::uuid' : f === 'join_room_inner' ? `'',''` : `'','',''`;
      await expect(db.as(boss, `select public.${f}(${arg})`), f).rejects.toThrow(
        /permission denied/u,
      );
    }
  });
});

describe('rooms without their content', () => {
  it('lists names, people, times and sizes, never a code or content', async () => {
    const host = await db.user();
    const room = await db.room(host, 'Secret launch');
    const secret = Buffer.from('the prompt nobody may read').toString('base64');
    expect(reason(await db.call(host, 'save_snapshot', room.id, secret))).toBe('ok');
    const list = await db.call(boss, 'admin_rooms', 'secret', 'open', 0);
    const rooms = list.rooms as Json[];
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({ name: 'Secret launch', people: 1, sessions: 2, here: 1 });
    expect(rooms[0]?.bytes).toBe(26);
    const detail = await db.call(boss, 'admin_room', room.id);
    const everything = JSON.stringify([list, detail, await db.call(boss, 'admin_overview', 30)]);
    expect(everything).not.toContain(room.code);
    expect(everything).not.toContain(secret);
    // not through the room's own functions either
    expect((await db.call(boss, 'load_snapshot', room.id)).state).toBeUndefined();
    expect(await db.as(boss, 'select * from public.room_snapshots')).toEqual([]);
    expect(await db.as(boss, 'select * from public.session_snapshots')).toEqual([]);
  });

  it('closes and deletes a room, and keeps a record of both', async () => {
    const host = await db.user();
    const room = await db.room(host, 'To close');
    expect(reason(await db.call(boss, 'admin_close_room', room.id))).toBe('ok');
    expect(reason(await db.call(boss, 'admin_close_room', room.id))).toBe('invalid');
    const late = await db.user();
    expect(reason(await db.call(late, 'join_room', room.code, 'Late'))).toBe('ended');
    expect(reason(await db.call(boss, 'admin_delete_room', room.id))).toBe('ok');
    expect(reason(await db.call(host, 'touch_room', room.id))).toBe('not_member');
    const log = (await db.call(boss, 'admin_history', 0)).entries as Json[];
    expect(log.slice(0, 2).map((e) => e.action)).toEqual(['delete_room', 'close_room']);
  });
});

describe('switches and limits', () => {
  it('maintenance, creating and joining can be turned off and on', async () => {
    const host = await db.user();
    const room = await db.room(host);
    const guest = await db.user();
    expect(await set('allow_create', false)).toBe('ok');
    expect(reason(await db.call(host, 'create_room', db.code(), 'x', 'Host'))).toBe('create_off');
    expect(await set('allow_create', true)).toBe('ok');
    expect(await set('allow_join', false)).toBe('ok');
    expect(reason(await db.call(guest, 'join_room', room.code, 'Guest'))).toBe('join_off');
    // someone with a seat comes back
    expect(reason(await db.call(host, 'join_room', room.code, 'Host'))).toBe('ok');
    expect(await set('allow_join', true)).toBe('ok');
    expect(await set('maintenance', true)).toBe('ok');
    expect(reason(await db.call(guest, 'join_room', room.code, 'Guest'))).toBe('maintenance');
    expect((await db.call(null, 'public_config')).maintenance).toBe(true);
    // rooms already open go on
    expect(reason(await db.call(host, 'touch_room', room.id))).toBe('ok');
    expect(await set('maintenance', false)).toBe('ok');
    expect(reason(await db.call(guest, 'join_room', room.code, 'Guest'))).toBe('ok');
  });

  it('limits come from the settings; nonsense is refused', async () => {
    expect(await set('rooms_per_hour', 1)).toBe('ok');
    const host = await db.user();
    await db.room(host);
    expect(reason(await db.call(host, 'create_room', db.code(), 'x', 'Host'))).toBe('rate_limited');
    expect(await set('rooms_per_hour', 5)).toBe('ok');

    expect(await set('sessions_per_room', 1)).toBe('ok');
    const room = await db.room(host);
    expect(reason(await db.call(host, 'create_session', room.id, 'One', [host]))).toBe('ok');
    expect(reason(await db.call(host, 'create_session', room.id, 'Two', [host]))).toBe('too_many');
    expect(await set('sessions_per_room', 24)).toBe('ok');

    expect(await set('room_idle_days', 2)).toBe('ok');
    await db.admin(
      `update public.rooms set last_active_at = now() - interval '3 days' where id = $1`,
      [room.id],
    );
    const late = await db.user();
    expect(reason(await db.call(late, 'join_room', room.code, 'Late'))).toBe('ended');
    expect(await set('room_idle_days', 5)).toBe('ok');

    for (const [key, value] of [
      ['room_idle_days', 0],
      ['room_idle_days', 2.5],
      ['room_idle_days', 'x'],
      ['maintenance', 'yes'],
      ['prompt_ideas', ['ok idea', 5]],
      ['banner', { on: true, text: 'x', tone: 'loud' }],
      ['unknown', true],
    ] as const) {
      expect(await set(key, value), key).toBe('invalid');
    }
    expect(await set('banner', { on: true, text: 'Hello', tone: 'info' })).toBe('ok');
    expect((await db.call(null, 'public_config')).banner).toMatchObject({ text: 'Hello' });
  });
});

describe('bans', () => {
  it('a banned browser loses its rooms and cannot create or join, until the ban is lifted', async () => {
    const host = await db.user();
    const room = await db.room(host);
    const bad = await db.user();
    await db.call(bad, 'join_room', room.code, 'Trouble');
    expect(reason(await db.call(boss, 'admin_ban', bad, 'spam', 7))).toBe('ok');
    expect(reason(await db.call(bad, 'touch_room', room.id))).toBe('removed');
    expect(reason(await db.call(bad, 'join_room', room.code, 'Trouble'))).toBe('banned');
    expect(reason(await db.call(bad, 'create_room', db.code(), 'x', 'T'))).toBe('banned');
    expect(reason(await db.call(bad, 'save_snapshot', room.id, 'eA=='))).toBe('not_member');
    const people = await db.call(boss, 'admin_people', 'trouble', 0);
    expect((people.people as Json[])[0]).toMatchObject({ uid: bad, banned: true });
    expect(reason(await db.call(boss, 'admin_unban', bad))).toBe('ok');
    expect(reason(await db.call(bad, 'join_room', room.code, 'Trouble'))).toBe('ok');
    // an admin cannot be banned
    expect(reason(await db.call(boss, 'admin_ban', boss, '', null))).toBe('invalid');
  });
});

describe('reports, messages, errors, usage', () => {
  it('a report holds names and the reporter’s words; only people of the room can write one', async () => {
    const host = await db.user();
    const room = await db.room(host, 'Reported room');
    const guest = await db.user();
    const stranger = await db.user();
    await db.call(guest, 'join_room', room.code, 'Meera');
    expect(reason(await db.call(stranger, 'report_room', room.id, 'spam', '', null))).toBe(
      'not_member',
    );
    expect(reason(await db.call(guest, 'report_room', room.id, 'nope', '', null))).toBe('invalid');
    expect(reason(await db.call(guest, 'report_room', room.id, 'abuse', 'Rude', host))).toBe('ok');
    const open = (await db.call(boss, 'admin_reports', 'open')).reports as Json[];
    expect(open[0]).toMatchObject({
      room_name: 'Reported room',
      reported_name: 'Host',
      category: 'abuse',
      message: 'Rude',
      room_exists: true,
    });
    expect(JSON.stringify(open)).not.toContain(room.code);
    expect(
      reason(await db.call(boss, 'admin_handle_report', open[0]?.id, 'resolved', 'Warned')),
    ).toBe('ok');
    expect((await db.call(boss, 'admin_reports', 'open')).reports).toEqual([]);
  });

  it('counts answers per model without content, and hides names of private servers', async () => {
    const host = await db.user();
    const room = await db.room(host);
    await db.call(host, 'note_answer', room.id, 'groq', 'fast-model', true, 100, 50, 200, 900);
    await db.call(host, 'note_answer', room.id, 'groq', 'fast-model', false, 0, 0, null, 100);
    await db.call(host, 'note_answer', room.id, 'custom', 'my-company-model', true, 1, 1, 5, 5);
    const usage = (await db.call(boss, 'admin_usage', 30)).models as Json[];
    expect(usage.find((m) => m.provider === 'groq')).toMatchObject({
      model: 'fast-model',
      answers: 2,
      failed: 1,
      input_tokens: 100,
      output_tokens: 50,
      first_ms: 200,
    });
    expect(JSON.stringify(usage)).not.toContain('my-company-model');
  });

  it('the same error is one row with a count', async () => {
    const u = await db.user();
    for (let i = 0; i < 3; i++) {
      expect(
        reason(await db.call(u, 'report_error', 'abcdef12', 'Boom', '/r/:code', 'Chrome')),
      ).toBe('ok');
    }
    const errors = (await db.call(boss, 'admin_errors', 'open')).errors as Json[];
    expect(errors[0]).toMatchObject({ message: 'Boom', count: 3 });
    expect(reason(await db.call(boss, 'admin_handle_error', 'abcdef12', 'resolved'))).toBe('ok');
  });

  it('answers the inbox and carries out a deletion request', async () => {
    const u = await db.user();
    const room = await db.room(u);
    await db.call(
      u,
      'submit_contact',
      'deletion',
      'Meera',
      'm@example.com',
      'Please delete it all',
    );
    const inbox = (await db.call(boss, 'admin_messages', 'open')).messages as Json[];
    expect(inbox[0]).toMatchObject({ kind: 'deletion', uid: u });
    expect(reason(await db.call(boss, 'admin_handle_message', inbox[0]?.id, 'resolved'))).toBe(
      'ok',
    );
    expect(await db.call(boss, 'admin_delete_person', u)).toEqual({ ok: true, rooms: 1 });
    expect(await db.admin('select 1 from public.rooms where id = $1', [room.id])).toEqual([]);
    expect(await db.admin('select 1 from auth.users where id = $1', [u])).toEqual([]);
    expect(reason(await db.call(boss, 'admin_delete_person', boss))).toBe('invalid');
  });
});

describe('legal pages', () => {
  it('saves a new version, keeps the old ones, and refuses to overwrite a newer one', async () => {
    const before = (await db.call(boss, 'admin_legal')).pages as Json[];
    const terms = before.find((p) => p.slug === 'terms');
    const v = Number(terms?.version);
    expect(await db.call(boss, 'admin_save_legal', 'terms', 'Terms', 'New text', v)).toEqual({
      ok: true,
      version: v + 1,
    });
    expect(reason(await db.call(boss, 'admin_save_legal', 'terms', 'Terms', 'Other', v))).toBe(
      'changed',
    );
    const after = await db.call(boss, 'admin_legal');
    const versions = (after.versions as Json[]).filter((x) => x.slug === 'terms');
    expect(versions[0]).toMatchObject({ version: v + 1, body: 'New text' });
    expect(versions[1]?.body).toBe(terms?.body);
  });
});

describe('overview', () => {
  it('has one entry per day and counts rooms and people', async () => {
    const o = await db.call(boss, 'admin_overview', 7);
    const days = o.days as Json[];
    expect(days).toHaveLength(7);
    expect(Number(days.at(-1)?.rooms)).toBeGreaterThan(0);
    expect(Number((o.storage as Json).database_bytes)).toBeGreaterThan(0);
  });
});
