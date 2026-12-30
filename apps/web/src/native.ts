/**
 * The Android app is this same site, packed into the app (Capacitor). Inside it the page's own
 * address is https://localhost, so anything that must reach the real site uses these helpers.
 */
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

export function isNativeApp(): boolean {
  const c = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c?.isNativePlatform?.() === true;
}

/** Where the site lives, as other people open it (links, QR codes). */
export function siteOrigin(): string {
  return isNativeApp() ? __SITE_URL__ : window.location.origin;
}

/** An address on the site's server. */
export function siteUrl(path: string): string {
  return isNativeApp() ? `${__SITE_URL__}${path}` : path;
}
