import { resolveEndpoint, type RoomModelChoice } from '@promptalong/providers';
import { relay } from './relay';

const warmed = new Set<string>();

/**
 * Opens the connection to the model's provider before the first Send (DNS, TLS, and waking the
 * forwarder take longer than the model's first word), so the answer starts sooner.
 */
export function warmModel(choice: RoomModelChoice): void {
  if (choice.kind !== 'byok') return;
  const endpoint = resolveEndpoint(choice);
  if (!endpoint) return;
  const url = endpoint.via === 'relay' ? relay()?.url : new URL(endpoint.baseUrl).origin;
  if (!url || warmed.has(url)) return;
  warmed.add(url);
  if (endpoint.via === 'relay') {
    void fetch(url).catch(() => undefined);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = url;
  link.crossOrigin = 'anonymous';
  document.head.append(link);
}
