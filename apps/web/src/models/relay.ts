import type { Relay } from '@promptalong/providers';
import { backend } from '../backend';
import { siteUrl } from '../native';

/** The site's forwarder for providers that do not take calls from web pages (api/relay.ts). */
export function relay(): Relay | undefined {
  const b = backend();
  if (!b.accessToken) return undefined;
  const token = b.accessToken.bind(b);
  return { url: siteUrl('/api/relay'), token };
}
