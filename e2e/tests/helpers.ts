import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

export interface Person {
  context: BrowserContext;
  page: Page;
  name: string;
}

/** A new browser context (like a separate laptop) with a display name already saved. */
/** The terms version the app asks about (apps/web/src/site/terms.ts). */
export const TERMS_VERSION = '2026-12-03';

/**
 * A person with their own browser. They have a name and already confirmed "18 or older + the
 * terms" unless `terms` is false (the tests of that step).
 */
export async function person(
  browser: Browser,
  name: string,
  options: { terms?: boolean } = {},
): Promise<Person> {
  const context = await browser.newContext();
  await context.addInitScript(
    ([n, version]) => {
      window.localStorage.setItem('promptalong:name', n);
      if (version) window.localStorage.setItem('promptalong:terms', version);
    },
    [name, options.terms === false ? '' : TERMS_VERSION] as const,
  );
  const page = await context.newPage();
  return { context, page, name };
}

/** True when the run syncs through Supabase instead of the local relay (E2E_REALTIME=supabase). */
export const ON_SUPABASE = process.env.E2E_REALTIME === 'supabase';

/**
 * Fills seats of a room straight through the local relay, without opening a browser for each
 * person (a room holds 16). A seat taken this way counts as present for 90 seconds.
 */
export async function takeSeats(code: string, count: number, prefix = 'seat'): Promise<void> {
  for (let i = 0; i < count; i++) {
    const res = await fetch('http://localhost:8787/api/join_room', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        uid: `${prefix}-${String(i)}-${code}`,
        code,
        displayName: `Seat ${String(i + 1)}`,
      }),
    });
    const json = (await res.json()) as { ok?: boolean; reason?: string };
    if (json.ok !== true) throw new Error(`seat ${String(i)}: ${json.reason ?? 'refused'}`);
  }
}

export async function closeAll(people: Person[]): Promise<void> {
  await Promise.all(people.map((p) => p.context.close()));
}

/** Creates a room from the lobby and returns its code. */
export async function createRoom(
  p: Person,
  roomName = 'Hackathon pitch',
  prompt = true,
): Promise<string> {
  await p.page.goto('/new');
  await p.page.getByLabel('Room name').fill(roomName);
  await p.page.getByRole('button', { name: 'Create room' }).click();
  await p.page.waitForURL(/\/r\/[1-9A-Z]{6}$/u);
  const share = p.page.getByRole('dialog', { name: 'Invite your team' });
  await expect(share).toBeVisible(); // opens once after creating a room
  await share.getByRole('button', { name: 'Close' }).click();
  await expect(share).toBeHidden();
  // a room opens in General, its chat (ADR-013); most tests work in the room's own session
  await expect(p.page.getByTestId('room-title')).toContainText(roomName);
  const code = p.page.url().split('/r/')[1];
  if (!code) throw new Error('no room code');
  if (prompt) await openRoomSession(p);
  return code;
}

export async function joinRoom(p: Person, code: string, prompt = true): Promise<void> {
  await p.page.goto(`/r/${code}`);
  await expect(p.page.getByTestId('session-list')).toBeVisible();
  if (prompt) await openRoomSession(p);
  else await expect(p.page.getByTestId('chat-input')).toBeVisible();
}

/** On narrow screens the session list is in a drawer. */
async function openSidebarOnPhone(p: Person): Promise<void> {
  if (await sessionItem(p, 'prompt').first().isVisible()) return;
  const open = p.page.getByTestId('open-sidebar');
  await expect(open).toBeVisible();
  await open.click();
}

function sessionItem(p: Person, kind: 'chat' | 'prompt') {
  return p.page.locator(
    `[data-testid="session-item"][data-kind="${kind}"][data-default="true"] button`,
  );
}

/** Opens the room's own session (the shared prompt everyone is in). */
export async function openRoomSession(p: Person): Promise<void> {
  await openSidebarOnPhone(p);
  await sessionItem(p, 'prompt').first().click();
  await expect(p.page.getByTestId('prompt-editor')).toBeVisible();
}

/** Opens General, the room's chat. */
export async function openGeneral(p: Person): Promise<void> {
  await openSidebarOnPhone(p);
  await sessionItem(p, 'chat').first().click();
  await expect(p.page.getByTestId('chat-input')).toBeVisible();
}

export function editor(p: Person) {
  return p.page.getByTestId('prompt-editor');
}

/** The prompt text without the remote cursor name labels. */
export async function promptText(p: Person): Promise<string> {
  return editor(p).evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.pa-caret').forEach((c) => {
      c.remove();
    });
    return Array.from(copy.querySelectorAll('p'))
      .map((para) => para.textContent)
      .join('\n');
  });
}

/** Puts the caret at the very end of the prompt. */
export async function focusEnd(p: Person): Promise<void> {
  await editor(p).click();
  await p.page.keyboard.press('Control+End');
}

export async function expectSameText(people: Person[], timeout = 10_000): Promise<string> {
  let last: string[] = [];
  await expect
    .poll(
      async () => {
        last = await Promise.all(people.map((p) => promptText(p)));
        return new Set(last).size;
      },
      { timeout },
    )
    .toBe(1);
  return last[0] ?? '';
}
