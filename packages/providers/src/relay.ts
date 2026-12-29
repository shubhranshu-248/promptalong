import type { Endpoint } from './catalog/index';
import { ProviderError } from './errors';

/**
 * The site's own forwarder (api/relay.ts), for providers that do not take calls from web pages.
 * It passes the request on and the answer back as it arrives; it stores and logs nothing.
 */
export interface Relay {
  url: string;
  /** this browser's sign-in: only people using the site may use the forwarder */
  token: () => Promise<string | null>;
}

export function keyHeaders(endpoint: Endpoint, key: string): Record<string, string> {
  if (!key) return {}; // a server on this computer often needs none
  return endpoint.protocol === 'messages'
    ? { 'x-api-key': key }
    : { Authorization: `Bearer ${key}` };
}

/** The request as it leaves this browser: straight to the provider, or through the forwarder. */
export async function relayed(
  endpoint: Endpoint,
  url: string,
  headers: Record<string, string>,
  relay: Relay | undefined,
): Promise<{ url: string; headers: Record<string, string> }> {
  if (endpoint.via !== 'relay') return { url, headers };
  const token = relay ? await relay.token() : null;
  if (!relay || !token) {
    throw new ProviderError(
      'unavailable',
      `${endpoint.label} can only be used on the live site, while you are online.`,
    );
  }
  return {
    url: relay.url,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(headers['Content-Type'] ? { 'Content-Type': headers['Content-Type'] } : {}),
      'x-relay-to': url,
      'x-relay-headers': JSON.stringify(headers),
    },
  };
}
