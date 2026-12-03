import { expect, test } from '@playwright/test';

test('landing page loads with its main actions', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Everyone prompts.');
  await expect(page.getByRole('link', { name: 'Start a room' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Join with a code' })).toBeVisible();
  // no live demo, no demo model (ADR-013)
  await expect(page.getByText(/live demo|demo model/iu)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('two people open the same room link in separate browsers', async ({ browser }) => {
  // Two isolated contexts (like two laptops) open the same link; shared typing is in collab.spec.
  const a = await browser.newContext();
  const b = await browser.newContext();
  try {
    const [pageA, pageB] = await Promise.all([a.newPage(), b.newPage()]);
    await Promise.all([pageA.goto('/r/k7q-m2x'), pageB.goto('/r/K7QM2X')]);
    for (const p of [pageA, pageB]) {
      await expect(p.getByRole('heading', { name: 'Join the room' })).toBeVisible();
      await expect(p.getByText('Room K7Q-M2X')).toBeVisible();
    }
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test('client-side navigation and unknown routes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
  await expect(page).toHaveURL(/\/privacy$/u);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy Policy');
  await expect(page).toHaveTitle('Privacy Policy - PromptAlong');
  // the old demo address goes home
  await page.goto('/demo');
  await expect(page).toHaveURL(/\/$/u);
  const missing = await page.goto('/does-not-exist');
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This page wandered off' })).toBeVisible();
});

test('self-hosted fonts and icons load from our own origin', async ({ page }) => {
  const foreign: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:')) foreign.push(r.url());
  });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('700 60px "Space Grotesk"'))).toBe(true);
  const icon = await page.request.get('/favicon.svg');
  expect(icon.ok()).toBe(true);
  expect(foreign).toEqual([]);
});

test('link previews point at an absolute image that exists', async ({ page, request }) => {
  await page.goto('/');
  const image = await page.locator('meta[property="og:image"]').getAttribute('content');
  const url = await page.locator('meta[property="og:url"]').getAttribute('content');
  expect(image).toMatch(/^https:\/\/[^/]+\/icons\/og-1200x630\.png$/u);
  expect(url).toMatch(/^https:\/\/[^/]+\/$/u);
  expect(await page.locator('meta[name="twitter:card"]').getAttribute('content')).toBe(
    'summary_large_image',
  );
  // The same file is served by this build (path only: the absolute host is the public site).
  const res = await request.get(new URL(image ?? '').pathname);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('image/png');
});
