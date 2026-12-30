/**
 * Tells the site's admin about errors in the app: which error, where in the code, which browser.
 * Never what anyone wrote: quoted parts of a message (they may hold content), codes, addresses and
 * anything that looks like a key are taken out here, before it leaves the browser.
 */
const MAX_PER_PAGE = 5;
const told = new Set<string>();

export function cleanError(text: string): string {
  return text
    .replace(/(["'`“‘«])[\s\S]*?(["'`”’»])/gu, '…')
    .replace(/\b(?:https?|wss?|blob):\S+/gu, '(address)')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/gu, '(email)')
    .replace(/\b[A-Za-z0-9_-]{20,}\b/gu, '…')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 200);
}

/** where the page is, without the room's code */
export const placeOf = (path: string) => path.replace(/^\/r\/[^/]+/u, '/r/:code').slice(0, 40);

/** the first place in our own code that the error came from, e.g. "RoomPage-x1.js:12:40" */
export function codePlace(stack: string | undefined): string {
  return (
    /([\w.-]+\.(?:js|mjs|tsx?)):(\d+):(\d+)/u
      .exec(stack ?? '')
      ?.slice(1)
      .join(':') ?? ''
  );
}

function browserName(): string {
  const ua = navigator.userAgent;
  const name =
    /(?:Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome)\/\d+/u.exec(ua)?.[0] ??
    /Version\/\d+/u.exec(ua)?.[0].replace('Version', 'Safari') ??
    'other';
  const system = /Android|iPhone|iPad|Windows|Mac OS X|CrOS|Linux/u.exec(ua)?.[0] ?? '';
  return `${name.replace('/', ' ')}${system ? ` on ${system}` : ''}`;
}

async function tell(error: unknown): Promise<void> {
  // only where someone is signed in already: the public pages never sign anyone in
  if (!/^\/(?:r\/|new)/u.test(window.location.pathname) || told.size >= MAX_PER_PAGE) return;
  const e = error instanceof Error ? error : null;
  if (e?.name === 'AbortError' || !navigator.onLine) return;
  const message = cleanError(
    e ? `${e.name}: ${e.message}` : 'Something was thrown that is no error',
  );
  const place = [placeOf(window.location.pathname), codePlace(e?.stack)].filter(Boolean).join(' ');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message + place));
  const id = [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (told.has(id)) return;
  told.add(id);
  const { backend } = await import('../backend');
  backend().reportError({ id, message, place, browser: browserName() });
}

export function watchErrors(): void {
  window.addEventListener('error', (e) => {
    void tell(e.error).catch(() => undefined);
  });
  window.addEventListener('unhandledrejection', (e) => {
    void tell(e.reason).catch(() => undefined);
  });
}
