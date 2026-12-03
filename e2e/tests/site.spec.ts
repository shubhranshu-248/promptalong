import { expect, test } from '@playwright/test';
import { closeAll, createRoom, person } from './helpers';

/** Phase 13: pages built ahead of time, search engines, 18+, contact, live numbers (ADR-013). */

test('public pages arrive as finished HTML with their own title, description and links', async ({
  request,
}) => {
  const pages = [
    ['/', 'Everyone prompts.', 'PromptAlong - Everyone prompts. One answer.'],
    ['/about', 'One prompt, many hands.', 'About PromptAlong - multiplayer prompting for teams'],
    ['/terms', 'Terms of Service', 'Terms of Service - PromptAlong'],
    ['/privacy', 'Grievance Officer', 'Privacy Policy - PromptAlong'],
    ['/acceptable-use', 'Do not use PromptAlong to', 'Acceptable Use Policy - PromptAlong'],
    ['/contact', 'Grievance Officer', 'Contact and grievances - PromptAlong'],
  ] as const;
  for (const [path, text, title] of pages) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    const html = await res.text();
    expect(html, path).toContain(text);
    expect(html, path).toContain(`<title>${title}</title>`);
    expect(html, path).toContain(
      `<link rel="canonical" href="https://promptalong.vercel.app${path}"`,
    );
    expect(html, path).toContain('<script id="pa-data" type="application/json">');
    expect(html, path).not.toContain('noindex');
  }
  const home = await (await request.get('/')).text();
  expect(home).toContain('"@type":"FAQPage"');
  expect(home).toContain('"@type":"WebApplication"');
});

test('rooms and the lobby are kept out of search engines; sitemap and robots', async ({
  request,
}) => {
  for (const path of ['/r/K7QM2X', '/new']) {
    expect(await (await request.get(path)).text()).toContain(
      '<meta name="robots" content="noindex" />',
    );
  }
  const sitemap = await (await request.get('/sitemap.xml')).text();
  for (const path of ['/about', '/terms', '/privacy', '/acceptable-use', '/contact']) {
    expect(sitemap).toContain(`<loc>https://promptalong.vercel.app${path}</loc>`);
  }
  expect(sitemap).not.toContain('/r/');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /r/');
  expect(robots).toContain('Sitemap: https://promptalong.vercel.app/sitemap.xml');
});

test('a built page comes alive in the browser without being drawn again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toBeVisible();
  // the theme switch works: the app has taken the page over
  const html = page.locator('html');
  const before = await html.getAttribute('data-theme');
  await page
    .getByRole('button', { name: /switch to/iu })
    .first()
    .click();
  await expect(html).not.toHaveAttribute('data-theme', before ?? '');
  await page.getByRole('link', { name: 'About' }).first().click();
  await expect(page).toHaveURL(/\/about$/u);
  await expect(page).toHaveTitle('About PromptAlong - multiplayer prompting for teams');
  expect(errors.filter((e) => /hydrat|did not match/iu.test(e))).toEqual([]);
});

test('joining by link asks once for "18 or older + the terms"', async ({ browser }) => {
  const asha = await person(browser, 'Asha');
  const ben = await person(browser, 'Ben', { terms: false });
  try {
    const code = await createRoom(asha, 'Water project', false);
    await ben.page.goto(`/r/${code}`);
    await expect(ben.page.getByRole('heading', { name: 'Join the room' })).toBeVisible();
    // the name is already known; the terms are not
    await expect(ben.page.getByLabel('Your display name')).toHaveValue('Ben');
    await ben.page.getByRole('button', { name: 'Join room' }).click();
    await expect(ben.page.getByRole('alert')).toContainText('18 and older');
    await ben.page.getByTestId('age-terms').check();
    await ben.page.getByRole('button', { name: 'Join room' }).click();
    await expect(ben.page.getByTestId('chat-input')).toBeVisible();
    // next time it does not ask again
    await ben.page.reload();
    await expect(ben.page.getByTestId('chat-input')).toBeVisible();
  } finally {
    await closeAll([asha, ben]);
  }
});

test('the contact page sends a message', async ({ page }) => {
  await page.goto('/contact');
  await page.getByLabel('Delete my data').check();
  await page.getByLabel('Your name').fill('Riya');
  await page.getByLabel('Email for our reply').fill('riya@example.com');
  await page.getByLabel('Message').fill('Please delete room K7QM2X and what I wrote as Riya.');
  await page.getByTestId('contact-send').click();
  await expect(page.getByTestId('contact-sent')).toContainText('riya@example.com');
});

test('the home page shows live numbers (counts only)', async ({ browser }) => {
  const asha = await person(browser, 'Asha');
  try {
    await createRoom(asha, 'Stats room');
    const visitor = await browser.newPage();
    await visitor.goto('/');
    const strip = visitor.getByTestId('live-stats');
    await expect(strip).toContainText('rooms open right now');
    await expect(strip.locator('dd').first()).not.toHaveText('–', { timeout: 10_000 });
    await visitor.close();
  } finally {
    await closeAll([asha]);
  }
});
