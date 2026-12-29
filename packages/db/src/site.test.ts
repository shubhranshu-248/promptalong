import { readFileSync } from 'node:fs';
import { TestDb, type Json } from './harness';

let db: TestDb;
beforeAll(async () => {
  db = await TestDb.create();
});
afterAll(async () => {
  await db.close();
});

const reason = (res: Json) => (res.ok === true ? 'ok' : String(res.reason));
const legal = (slug: string) =>
  readFileSync(new URL(`../../../apps/web/content/legal/${slug}.md`, import.meta.url), 'utf8');

interface LegalPage {
  slug: string;
  title: string;
  body: string;
  version: number;
}

describe('legal pages', () => {
  it('anyone can read them; the database copy is the repository copy', async () => {
    const pages = (await db.admin<{ p: LegalPage[] }>('select public.list_legal_pages() as p'))[0]
      ?.p;
    expect(pages?.map((p) => [p.slug, p.title, p.version])).toEqual([
      ['acceptable-use', 'Acceptable Use Policy', 2],
      ['privacy', 'Privacy Policy', 2],
      ['terms', 'Terms of Service', 2],
    ]);
    for (const p of pages ?? []) expect(p.body).toBe(legal(p.slug));
    // the first version is kept beside it
    expect(
      await db.admin('select slug, version from public.legal_page_versions order by slug'),
    ).toHaveLength(6);
  });

  it('nobody can write them from the app', async () => {
    const u = await db.user();
    await expect(
      db.as(u, `update public.legal_pages set body = 'x' where slug = 'terms'`),
    ).rejects.toThrow(/permission denied/u);
  });
});

describe('18+ and the terms', () => {
  it('records the acceptance once per version', async () => {
    const u = await db.user();
    expect(reason(await db.call(u, 'accept_terms', '2026-12-03'))).toBe('ok');
    expect(reason(await db.call(u, 'accept_terms', '2026-12-03'))).toBe('ok');
    expect(reason(await db.call(u, 'accept_terms', 'bad version!'))).toBe('invalid');
    expect(
      await db.admin('select version, adult from public.terms_acceptance where uid = $1', [u]),
    ).toEqual([{ version: '2026-12-03', adult: true }]);
  });
});

describe('contact page', () => {
  it('stores a message; checks it; at most 5 an hour; nobody can read them', async () => {
    const u = await db.user();
    const send = (kind: string, email: string, message: string) =>
      db.call(u, 'submit_contact', kind, 'Riya', email, message);
    expect(reason(await send('deletion', 'riya@example.com', 'Please delete room K7QM2X.'))).toBe(
      'ok',
    );
    expect(reason(await send('spam', 'riya@example.com', 'Hello there friend'))).toBe('invalid');
    expect(reason(await send('contact', 'not-an-email', 'Hello there friend'))).toBe('invalid');
    expect(reason(await send('contact', 'riya@example.com', 'short'))).toBe('invalid');
    for (let i = 0; i < 4; i++) {
      expect(reason(await send('contact', 'riya@example.com', 'Hello there friend'))).toBe('ok');
    }
    expect(reason(await send('grievance', 'riya@example.com', 'Hello there friend'))).toBe(
      'rate_limited',
    );
    await expect(db.as(u, 'select * from public.contact_messages')).rejects.toThrow(
      /permission denied/u,
    );
  });
});

describe('live numbers', () => {
  it('counts rooms, people and sends; only members of open rooms count a Send', async () => {
    const host = await db.user();
    const room = await db.room(host, 'Stats room');
    const stranger = await db.user();
    expect(reason(await db.call(host, 'note_send', room.id))).toBe('ok');
    expect(reason(await db.call(host, 'note_send', room.id))).toBe('ok');
    expect(reason(await db.call(stranger, 'note_send', room.id))).toBe('not_member');
    const stats = (
      await db.admin<{ s: Record<string, number> }>('select public.public_stats() as s')
    )[0]?.s;
    expect(stats?.rooms_open_now).toBeGreaterThanOrEqual(1);
    expect(stats?.people_now).toBeGreaterThanOrEqual(1);
    expect(stats?.rooms_this_week).toBeGreaterThanOrEqual(1);
    expect(stats?.prompts_this_week).toBe(2);
    await db.call(host, 'end_room', room.id);
    expect(reason(await db.call(host, 'note_send', room.id))).toBe('closed');
    // the numbers carry no names, codes or content
    expect(Object.keys(stats ?? {}).sort()).toEqual([
      'people_now',
      'prompts_this_week',
      'rooms_open_now',
      'rooms_this_week',
    ]);
  });
});
