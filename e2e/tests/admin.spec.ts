import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** What the database answers (its own rules are tested in packages/db/src/admin.test.ts). */
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ID = '0b9ff0a4-5a1f-4a3d-9f0e-0d3f7d1c2b3a';
const SETTINGS = {
  maintenance: false,
  maintenance_message: '',
  allow_create: true,
  allow_join: true,
  allow_voice: true,
  banner: { on: false, text: '', tone: 'info' },
  room_idle_days: 5,
  keep_closed_days: 30,
  rooms_per_hour: 5,
  joins_per_hour: 30,
  sessions_per_room: 24,
  prompt_ideas: [],
  credit_line: '',
  about: '',
};
const ANSWERS: Record<string, object> = {
  admin_overview: {
    now: {
      people_now: 7,
      rooms_open_now: 3,
      rooms_open: 24,
      rooms_total: 61,
      rooms_locked: 2,
      devices_month: 140,
      sessions: 90,
      reports_open: 1,
      messages_open: 2,
      errors_open: 0,
    },
    storage: { database_bytes: 380 * 1024 * 1024, rooms_bytes: 9_000_000, sessions_bytes: 60_000 },
    cleanup: false,
    days: Array.from({ length: 30 }, (_, i) => ({
      day: day(29 - i),
      sends: (i * 7) % 23,
      rooms: i % 5,
      joins: (i * 3) % 11,
      new_people: i % 7,
      peak_people: i % 9,
      calls: i % 3,
    })),
  },
  admin_usage: {
    models: [
      {
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        answers: 210,
        failed: 4,
        input_tokens: 912_000,
        output_tokens: 140_000,
        first_ms: 420,
        total_ms: 2900,
      },
    ],
    days: [
      { day: day(1), answers: 100, failed: 2, first_ms: 400 },
      { day: day(0), answers: 110, failed: 2, first_ms: 440 },
    ],
  },
  admin_rooms: {
    total: 1,
    rooms: [
      {
        id: ID,
        name: 'Hackathon pitch',
        locked: true,
        created_at: at(9000),
        last_active_at: at(3),
        closed_at: null,
        closed_reason: null,
        here: 3,
        people: 5,
        sessions: 4,
        bytes: 82_000,
        reports: 1,
      },
    ],
  },
  admin_room: {
    people: [
      {
        uid: ID,
        name: 'Aarav',
        joined_at: at(900),
        last_seen_at: at(1),
        host: true,
        removed: false,
        banned: false,
        here: true,
      },
    ],
    sessions: [{ name: 'General', kind: 'chat', created_at: at(900), people: 5 }],
  },
  admin_people: {
    total: 1,
    people: [
      {
        uid: ID,
        name: 'Aarav',
        rooms: 3,
        hosting: 1,
        removed_from: 0,
        first_at: at(9000),
        last_at: at(2),
        banned: false,
      },
    ],
    bans: [],
  },
  admin_reports: {
    reports: [
      {
        id: ID,
        room_id: ID,
        room_name: 'Hackathon pitch',
        reported_uid: ID,
        reported_name: 'Kabir',
        category: 'spam',
        message: 'Keeps posting links.',
        status: 'open',
        created_at: at(60),
        room_exists: true,
        room_closed: false,
        banned: false,
      },
    ],
  },
  admin_messages: {
    messages: [
      {
        id: ID,
        uid: ID,
        kind: 'deletion',
        name: 'Meera',
        email: 'meera@example.com',
        message: 'Please delete my rooms.',
        status: 'open',
        created_at: at(32_000),
      },
    ],
  },
  admin_errors: {
    errors: [
      {
        id: 'abcdef1234',
        message: 'TypeError: x is undefined',
        place: '/r/:code RoomPage.js:1:2',
        browser: 'Chrome 140 on Android',
        count: 3,
        first_at: at(900),
        last_at: at(5),
        status: 'open',
      },
    ],
  },
  admin_settings: { settings: SETTINGS, defaults: SETTINGS },
  admin_legal: {
    pages: ['acceptable-use', 'privacy', 'terms'].map((slug) => ({
      slug,
      title: slug,
      body: '## One\n\nText.',
      version: 2,
      updated_at: at(9000),
    })),
    versions: [1, 2].map((version) => ({
      slug: 'terms',
      version,
      title: 'terms',
      body: `## One\n\nText ${String(version)}.`,
      saved_at: at(9000),
    })),
  },
  admin_history: {
    entries: [{ id: 1, at: at(4), action: 'close_room', target: ID, details: { name: 'Old' } }],
  },
};

async function signIn(page: Page): Promise<{ fn: string; body: Record<string, unknown> }[]> {
  const calls: { fn: string; body: Record<string, unknown> }[] = [];
  await page.route(/\/api\/admin_/u, async (route) => {
    const fn = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (route.request().method() === 'POST') calls.push({ fn, body });
    const ok = fn !== 'admin_me' || body.password === 'the right one';
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      json: ok ? { ok: true, ...ANSWERS[fn] } : { ok: false, reason: 'not_admin' },
    });
  });
  await page.goto('/pa-control');
  await page.getByLabel('E-mail').fill('admin@example.com');
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('did not match');
  await page.getByLabel('Password').fill('the right one');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  return calls;
}

const TABS = [
  'Overview',
  'Models and speed',
  'Rooms',
  'People and blocks',
  'Reports',
  'Inbox',
  'Errors',
  'Switches and limits',
  'Site content',
  'Legal pages',
  'History',
];

for (const width of [1280, 390]) {
  test(`every admin screen works and passes the audit at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await signIn(page);
    for (const tab of TABS) {
      await page.getByTestId('admin-nav').getByRole('button', { name: tab }).click();
      await expect(page.getByRole('heading', { level: 1, name: tab })).toBeVisible();
      await expect(page.getByText('Loading…')).toHaveCount(0);
      const found = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(found.violations.map((v) => `${tab}: ${v.id} ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wide, tab).toBeLessThanOrEqual(0);
      if (process.env.ADMIN_SHOTS) {
        await page.screenshot({
          path: `${process.env.ADMIN_SHOTS}/${String(width)}-${tab.replaceAll(' ', '-')}.png`,
          fullPage: true,
        });
      }
    }
  });
}

test('deleting a room must be typed out; switching something off asks first', async ({ page }) => {
  const calls = await signIn(page);
  const nav = page.getByTestId('admin-nav');
  await nav.getByRole('button', { name: 'Rooms' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('admin-confirm')).toBeDisabled();
  await page.getByLabel(/^Type/u).fill('delete');
  await page.getByTestId('admin-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(calls.find((c) => c.fn === 'admin_delete_room')?.body).toMatchObject({ p_room: ID });

  await nav.getByRole('button', { name: 'Switches and limits' }).click();
  await page.getByRole('switch', { name: 'Maintenance mode' }).click();
  expect(calls.some((c) => c.fn === 'admin_save_setting')).toBe(false);
  await page.getByTestId('admin-confirm').click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(calls.find((c) => c.fn === 'admin_save_setting')?.body).toMatchObject({
    p_key: 'maintenance',
    p_value: true,
  });
});

test('the site follows the settings: maintenance, announcement, credit line', async ({ page }) => {
  await page.route(/\/api\/public_config/u, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      json: {
        ...SETTINGS,
        maintenance: true,
        maintenance_message: 'Back at six.',
        credit_line: 'By two friends',
      },
    }),
  );
  await page.goto('/new');
  await expect(page.getByTestId('site-banner')).toContainText('Back at six.');
  await expect(page.getByRole('button', { name: 'Create room' })).toBeDisabled();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('site-banner')).toHaveCount(0);
  await page.goto('/about');
  await expect(page.getByTestId('made-by')).toHaveText('By two friends');
});
