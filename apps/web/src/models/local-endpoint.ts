import { isLocalHost, resolveEndpoint, type RoomModelChoice } from '@promptalong/providers';

/** Servers on this computer often need no key at all. */
export function needsNoKey(choice: Pick<RoomModelChoice, 'endpoint' | 'baseUrl' | 'protocol'>) {
  const endpoint = resolveEndpoint(choice);
  return endpoint ? isLocalHost(new URL(endpoint.baseUrl).hostname) : false;
}
