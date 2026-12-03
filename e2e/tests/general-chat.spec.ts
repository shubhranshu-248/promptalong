import { expect, test } from '@playwright/test';
import {
  closeAll,
  createRoom,
  joinRoom,
  ON_SUPABASE,
  openGeneral,
  person,
  type Person,
} from './helpers';

/** General chat and host rules (ADR-013, Phase 12). */

const messages = (p: Person) => p.page.getByTestId('chat-message');

async function say(p: Person, text: string) {
  await p.page.getByTestId('chat-input').fill(text);
  await p.page.getByTestId('chat-input').press('Enter');
}

async function menu(p: Person, item: string | RegExp) {
  await p.page.getByRole('button', { name: 'Room menu' }).click();
  await p.page.getByRole('menuitem', { name: item }).click();
}

test.describe('General chat', () => {
  test('a room opens in General; messages, mentions, replies and reactions reach everyone', async ({
    browser,
  }) => {
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await expect(asha.page.getByTestId('chat-empty')).toContainText('Plan it here first');
      await expect(asha.page.getByTestId('open-room-session')).toHaveText('Open Water project');
      await joinRoom(ben, code, false);

      // a mention picked from the list
      await asha.page.getByTestId('chat-input').fill('Plan: three slides. @Be');
      await expect(asha.page.getByTestId('mention-picker')).toContainText('Ben');
      await asha.page.getByTestId('chat-input').press('Enter');
      await expect(asha.page.getByTestId('chat-input')).toHaveValue('Plan: three slides. @Ben ');
      await asha.page.getByTestId('chat-input').press('End');
      await asha.page.keyboard.type('can you take the intro?');
      await asha.page.getByTestId('chat-input').press('Enter');

      await expect(messages(ben)).toHaveCount(1);
      await expect(messages(ben).getByTestId('chat-mention')).toHaveText('@Ben');

      // a reply
      await messages(ben).first().hover();
      await messages(ben).first().getByTestId('chat-reply').click();
      await expect(ben.page.getByTestId('chat-replying')).toContainText('Asha');
      await say(ben, 'Yes, and I will keep it under a minute.');
      await expect(messages(asha)).toHaveCount(2);
      await expect(messages(asha).nth(1).getByTestId('chat-reply-quote')).toContainText(
        'Plan: three slides',
      );

      // a reaction
      await messages(asha).nth(1).hover();
      await messages(asha).nth(1).getByTestId('chat-react').click();
      await asha.page.getByTestId('chat-reaction-option').first().click();
      await expect(messages(ben).nth(1).getByTestId('chat-reaction')).toContainText('1');
      await expect(messages(ben).nth(1).getByTestId('chat-reaction')).toHaveAttribute(
        'aria-pressed',
        'false',
      );

      // nothing in General goes to a model: there is no prompt editor here
      await expect(ben.page.getByTestId('prompt-editor')).toHaveCount(0);
    } finally {
      await closeAll([asha, ben]);
    }
  });

  test('a mention shows on General for someone in another session; Use as context', async ({
    browser,
  }) => {
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await joinRoom(ben, code); // Ben works in the room's session
      await say(asha, '@Ben the audience is first-years');
      // Asha picked nothing from the list: the name typed in full still counts
      await expect(
        ben.page
          .locator('[data-testid="session-item"][data-kind="chat"]')
          .getByTestId('session-mention'),
      ).toBeVisible();

      // Asha puts her own message into the room's session as context
      await messages(asha).first().hover();
      await messages(asha).first().getByTestId('chat-use-context').click();
      await expect(asha.page.getByTestId('access-notice')).toContainText(
        'Added to the context of Water project',
      );
      await ben.page
        .getByRole('button', { name: /Context/u })
        .first()
        .click();
      await expect(ben.page.getByTestId('context-panel').getByTestId('context-item')).toContainText(
        'From General · Asha',
      );
      await openGeneral(ben);
      await expect(
        ben.page
          .locator('[data-testid="session-item"][data-kind="chat"]')
          .getByTestId('session-mention'),
      ).toHaveCount(0);
    } finally {
      await closeAll([asha, ben]);
    }
  });
});

test.describe('host rules', () => {
  test('General cannot be renamed and no session can be deleted', async ({ browser }) => {
    const asha = await person(browser, 'Asha');
    try {
      await createRoom(asha, 'Water project', false);
      const general = asha.page.locator('[data-testid="session-item"][data-kind="chat"]');
      await general.hover();
      await expect(general.getByRole('button', { name: /Session actions/u })).toHaveCount(0);
      const own = asha.page.locator('[data-testid="session-item"][data-kind="prompt"]');
      await own.hover();
      await own.getByRole('button', { name: /Session actions/u }).click();
      await expect(asha.page.getByRole('menuitem', { name: 'Rename…' })).toBeVisible();
      await expect(asha.page.getByRole('menuitem', { name: /Delete/u })).toHaveCount(0);
    } finally {
      await closeAll([asha]);
    }
  });

  test('the host hands over before leaving', async ({ browser }) => {
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await joinRoom(ben, code, false);
      await expect(asha.page.getByLabel('2 people in the room')).toBeVisible();
      await menu(asha, 'Leave room');
      const dialog = asha.page.getByRole('dialog', { name: 'Choose the next host' });
      await expect(dialog).toBeVisible();
      await dialog.getByTestId('leave-hand-over').click();
      await asha.page.waitForURL((url) => !url.pathname.startsWith('/r/'));
      await expect(ben.page.getByTestId('access-notice')).toContainText('You are the host now');
      await ben.page.getByRole('button', { name: 'Room menu' }).click();
      await expect(ben.page.getByTestId('menu-end-room')).toBeVisible();
    } finally {
      await closeAll([asha, ben]);
    }
  });

  test('ending the room: read-only for the people in it, closed to newcomers', async ({
    browser,
  }) => {
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    const cara = await person(browser, 'Cara');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await joinRoom(ben, code, false);
      await say(ben, 'Done for today');
      await menu(asha, 'End room for everyone…');
      await asha.page.getByTestId('confirm-access').click();
      for (const p of [asha, ben]) {
        await expect(p.page.getByTestId('room-ended-banner')).toBeVisible({ timeout: 15_000 });
        await expect(p.page.getByTestId('chat-read-only')).toBeVisible();
        await expect(messages(p)).toHaveCount(1);
      }
      await asha.page
        .locator('[data-testid="session-item"][data-kind="prompt"] button')
        .first()
        .click();
      await expect(asha.page.getByTestId('prompt-read-only')).toBeVisible();
      await cara.page.goto(`/r/${code}`);
      await expect(cara.page.getByTestId('room-ended')).toBeVisible();
    } finally {
      await closeAll([asha, ben, cara]);
    }
  });

  test('a locked room: newcomers wait, people who were in it come back', async ({ browser }) => {
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    const cara = await person(browser, 'Cara');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await joinRoom(ben, code, false);
      await menu(asha, 'Lock room');
      await cara.page.goto(`/r/${code}`);
      await expect(cara.page.getByTestId('room-locked')).toBeVisible();
      await ben.page.reload();
      await expect(ben.page.getByTestId('chat-input')).toBeVisible();
    } finally {
      await closeAll([asha, ben, cara]);
    }
  });

  test('the host drops out: after a minute the second person is host; the host gets it back', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    const cara = await person(browser, 'Cara');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await joinRoom(ben, code, false);
      await joinRoom(cara, code, false);
      // power cut: Asha's tab is gone (her browser keeps who she is)
      await asha.page.close();
      await expect(ben.page.getByTestId('access-notice')).toContainText('You are the host now', {
        timeout: 120_000,
      });
      await expect(cara.page.getByTestId('access-notice')).toContainText('Ben is the host now');
      // Asha is back
      const back = await asha.context.newPage();
      await back.goto(`/r/${code}`);
      await expect(back.getByTestId('chat-input')).toBeVisible();
      await expect(ben.page.getByTestId('access-notice')).toContainText('Asha is the host now', {
        timeout: 45_000,
      });
    } finally {
      await closeAll([asha, ben, cara]);
    }
  });

  test('a quiet room says so; a room unused for 5 days is closed to newcomers', async ({
    browser,
  }) => {
    test.skip(ON_SUPABASE, 'ages the room through the local relay');
    const asha = await person(browser, 'Asha');
    const ben = await person(browser, 'Ben');
    const cara = await person(browser, 'Cara');
    try {
      const code = await createRoom(asha, 'Water project', false);
      await asha.page.close();
      const age = async (days: number) => {
        const res = await fetch('http://localhost:8787/api/test_age_room', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ uid: 'e2e-test-runner', code, ms: days * 24 * 3600 * 1000 }),
        });
        expect(((await res.json()) as { ok?: boolean }).ok).toBe(true);
      };
      await age(4.5);
      await joinRoom(ben, code, false);
      await expect(ben.page.getByTestId('quiet-banner')).toContainText('4 days');
      await ben.context.close();
      await age(6);
      await cara.page.goto(`/r/${code}`);
      await expect(cara.page.getByTestId('room-ended')).toBeVisible();
    } finally {
      await closeAll([asha, cara]);
    }
  });
});
