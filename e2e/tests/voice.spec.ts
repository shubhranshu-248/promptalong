import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { closeAll, createRoom, editor, joinRoom, person, promptText, type Person } from './helpers';

// a made-up microphone (it beeps) that needs no permission
test.use({
  launchOptions: {
    ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {}),
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--disable-features=WebRtcHideLocalIpsWithMdns',
    ],
  },
});

const faces = (p: Person) => p.page.getByTestId('call-bar').getByTestId('call-person');

test.describe('voice', () => {
  test('three people talk: they hear each other, the host mutes and removes', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const aarav = await person(browser, 'Aarav');
    const meera = await person(browser, 'Meera');
    const kabir = await person(browser, 'Kabir');
    const people = [aarav, meera, kabir];
    try {
      const code = await createRoom(aarav);
      await joinRoom(meera, code);
      await joinRoom(kabir, code);
      await aarav.page.getByTestId('voice-button').click();
      await expect(faces(aarav)).toHaveCount(1);
      // the others are told and can join
      await expect(meera.page.getByTestId('call-invite')).toContainText('Aarav is in a voice call');
      await meera.page.getByTestId('call-join').click();
      await kabir.page.getByTestId('call-join').click();
      for (const p of people) {
        await expect(faces(p)).toHaveCount(3);
        await expect(p.page.locator('[data-testid="call-person"][data-link="on"]')).toHaveCount(3, {
          timeout: 20_000,
        });
        // sound arrives from both others
        await expect(p.page.locator('audio[data-voice]')).toHaveCount(2);
      }
      await expect(
        meera.page.locator('[data-testid="call-person"][data-speaking="true"]').first(),
      ).toBeVisible();
      const axe = await new AxeBuilder({ page: aarav.page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
        .analyze();
      expect(axe.violations.map((v) => v.id)).toEqual([]);

      // the call goes on while someone reads another session
      await meera.page.getByTestId('session-item').filter({ hasText: 'General' }).click();
      await expect(meera.page.getByTestId('call-bar')).toContainText('In Hackathon pitch');
      await expect(faces(aarav)).toHaveCount(3);

      // the host mutes Kabir, then takes them out
      await aarav.page.getByRole('button', { name: /^Kabir:/u }).click();
      await aarav.page.getByRole('menuitem', { name: 'Mute Kabir' }).click();
      await expect(kabir.page.getByTestId('call-mute')).toHaveAttribute('aria-pressed', 'true');
      await aarav.page.getByRole('button', { name: /^Kabir:/u }).click();
      await aarav.page.getByRole('menuitem', { name: 'Take out of the call' }).click();
      await expect(kabir.page.getByTestId('access-notice')).toContainText('took you out');
      await expect(faces(aarav)).toHaveCount(2);
      // only the host has that menu
      await expect(meera.page.getByRole('button', { name: /^Aarav:/u })).toHaveCount(0);

      await meera.page.getByTestId('call-leave').click();
      await expect(faces(aarav)).toHaveCount(1);
      await aarav.page.getByTestId('call-leave').click();
      await expect(kabir.page.getByTestId('call-invite')).toHaveCount(0);
    } finally {
      await closeAll(people);
    }
  });

  test('the host has the call written down; one person stays out of it', async ({ browser }) => {
    test.setTimeout(60_000);
    const aarav = await person(browser, 'Aarav');
    const meera = await person(browser, 'Meera');
    try {
      let asked = 0;
      await aarav.page.route('https://api.groq.com/**', async (route) => {
        const url = route.request().url();
        const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (route.request().method() === 'OPTIONS') await route.fulfill({ status: 204, headers });
        else if (url.endsWith('/audio/transcriptions')) {
          asked += 1;
          await route.fulfill({ headers, json: { text: 'chalo shuru karte hain' } });
        } else await route.fulfill({ headers, json: { data: [] } });
      });
      const code = await createRoom(aarav);
      await joinRoom(meera, code);
      await aarav.page.getByTestId('model-button').click();
      const dialog = aarav.page.getByRole('dialog', { name: 'Model for this session' });
      await dialog.getByText('Your API key', { exact: true }).click();
      await dialog.getByLabel('Provider', { exact: true }).selectOption('groq');
      await dialog.getByTestId('key-input').fill('gsk_test_0123456789abcdef');
      await dialog.getByRole('button', { name: 'Use for this session' }).click();
      await expect(dialog).toBeHidden();
      await aarav.page.getByTestId('voice-button').click();
      await meera.page.getByTestId('call-join').click();
      await expect(meera.page.locator('[data-link="on"]')).toHaveCount(2, { timeout: 20_000 });
      await meera.page.getByTestId('call-options').click();
      await meera.page.getByRole('menuitemcheckbox', { name: /Keep me out/u }).click();
      await meera.page.keyboard.press('Escape');
      // nobody but the host can switch it on
      await meera.page.getByTestId('call-options').click();
      await expect(meera.page.getByRole('menuitem', { name: /transcript/u })).toHaveCount(0);
      await meera.page.keyboard.press('Escape');

      await aarav.page.getByTestId('call-options').click();
      await aarav.page.getByRole('menuitem', { name: /Write a transcript/u }).click();
      await expect(meera.page.getByTestId('transcript-banner')).toContainText('You are kept out');
      await expect(aarav.page.getByTestId('transcript-banner')).toBeVisible();
      await expect.poll(() => asked, { timeout: 45_000 }).toBeGreaterThan(0);
      await aarav.page.getByTestId('call-options').click();
      await aarav.page.getByRole('menuitem', { name: /Stop and save/u }).click();
      await expect(meera.page.getByTestId('transcript-banner')).toHaveCount(0);
      await expect(aarav.page.getByTestId('context-button')).toContainText('1');
      await meera.page.getByTestId('context-button').click();
      await expect(meera.page.getByTestId('context-panel')).toContainText('Call,');
    } finally {
      await closeAll([aarav, meera]);
    }
  });

  test('speaking a prompt: a notice once, a preview to correct, then it goes in', async ({
    browser,
  }) => {
    const aarav = await person(browser, 'Aarav');
    try {
      await aarav.context.addInitScript(() => {
        class Speech {
          onresult: ((e: unknown) => void) | null = null;
          onend: (() => void) | null = null;
          start() {
            setTimeout(() => {
              const said = Object.assign([{ transcript: 'ek pitch deck banao' }], {
                isFinal: true,
              });
              this.onresult?.({ results: [said] });
            }, 50);
          }
          stop() {
            this.onend?.();
          }
          abort() {
            this.onend?.();
          }
        }
        Object.assign(window, { SpeechRecognition: Speech, webkitSpeechRecognition: Speech });
      });
      await createRoom(aarav);
      await aarav.page.getByTestId('dictate').click();
      await expect(aarav.page.getByTestId('dictate-notice')).toContainText('Google');
      await aarav.page.getByRole('button', { name: 'OK, start' }).click();
      await expect(aarav.page.getByTestId('dictate-text')).toHaveValue('ek pitch deck banao');
      await expect.poll(() => promptText(aarav)).toBe(''); // nothing goes in by itself
      await aarav.page.getByRole('button', { name: 'Pause' }).click();
      await aarav.page.getByTestId('dictate-text').fill('Ek pitch deck banao, 5 slides');
      await aarav.page.getByRole('button', { name: 'Insert' }).click();
      await expect.poll(() => promptText(aarav)).toBe('Ek pitch deck banao, 5 slides');
      await expect(editor(aarav).locator('[data-author]')).toHaveCount(1);
      await aarav.page.getByTestId('dictate').click();
      await expect(aarav.page.getByTestId('dictate-notice')).toHaveCount(0);
    } finally {
      await closeAll([aarav]);
    }
  });
});
