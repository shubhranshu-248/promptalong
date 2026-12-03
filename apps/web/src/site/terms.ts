import type { RoomBackend } from '../backend';
import { safeStorage } from '../room/storage';

/**
 * The terms version people confirm with "I am 18 or older and I agree to the Terms and the
 * Privacy Policy" (ADR-013). A new version asks everyone again.
 */
export const TERMS_VERSION = '2026-12-03';
const KEY = 'promptalong:terms';

export function hasAcceptedTerms(): boolean {
  return safeStorage.get(KEY) === TERMS_VERSION;
}

export function acceptTermsHere(): void {
  safeStorage.set(KEY, TERMS_VERSION);
}

let recorded = false;

/** Once per page: tells the server (the browser's anonymous user) what was accepted. */
export function recordTerms(backend: RoomBackend): void {
  if (recorded || !hasAcceptedTerms()) return;
  recorded = true;
  void backend.acceptTerms(TERMS_VERSION).then((res) => {
    if (!res.ok) recorded = false;
  });
}
