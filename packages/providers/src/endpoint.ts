import { CUSTOM_ENDPOINT, ENDPOINTS, findEndpoint, type Endpoint } from './catalog/index';
import type { RoomModelChoice } from './types';

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])$/u;

/** true for a server on this computer (http is fine there, and only the browser can reach it) */
export function isLocalHost(hostname: string): boolean {
  return LOCAL.test(hostname);
}

/**
 * The base address of a custom endpoint, tidied up: https (http only on this computer), no
 * credentials or query, and without the "/chat/completions" people often paste along.
 */
export function cleanBaseUrl(input: string): string | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 300) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//iu.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const local = isLocalHost(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!local && !url.hostname.includes('.')) return null;
  const path = url.pathname
    .replace(/\/(?:chat\/completions|messages|models)\/?$/u, '')
    .replace(/\/+$/u, '');
  return `${url.origin}${path}`;
}

/** The endpoint a room's choice names: one of the catalog, or a custom address. */
export function resolveEndpoint(
  choice: Pick<RoomModelChoice, 'endpoint' | 'baseUrl' | 'protocol'>,
): Endpoint | undefined {
  if (choice.endpoint !== CUSTOM_ENDPOINT) return findEndpoint(choice.endpoint);
  const baseUrl = cleanBaseUrl(choice.baseUrl ?? '');
  if (!baseUrl) return undefined;
  const url = new URL(baseUrl);
  // the headers of the messages format are the same wherever it is spoken
  const headers =
    choice.protocol === 'messages'
      ? ENDPOINTS.find((e) => e.protocol === 'messages')?.headers
      : undefined;
  return {
    id: CUSTOM_ENDPOINT,
    label: url.host,
    baseUrl,
    keysUrl: '',
    host: url.host,
    models: [],
    protocol: choice.protocol ?? 'chat',
    via: isLocalHost(url.hostname) ? 'direct' : 'relay',
    ...(headers ? { headers } : {}),
  };
}

/**
 * Where a key is kept in this browser. A custom endpoint's key is kept under its address: if
 * someone in the room points the model at another server, that server never gets the key.
 */
export function keyIdFor(choice: Pick<RoomModelChoice, 'endpoint' | 'baseUrl'>): string {
  if (choice.endpoint !== CUSTOM_ENDPOINT) return choice.endpoint ?? '';
  return `${CUSTOM_ENDPOINT}:${cleanBaseUrl(choice.baseUrl ?? '') ?? ''}`;
}
