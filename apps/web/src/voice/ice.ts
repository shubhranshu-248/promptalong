import { backend } from '../backend';
import { siteUrl } from '../native';

const STUN: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];

/** The servers that help two browsers connect; without an answer in time, the free public one. */
export async function iceServers(): Promise<RTCIceServer[]> {
  const b = backend();
  if (!b.accessToken) return [];
  try {
    const token = await b.accessToken();
    const res = await fetch(siteUrl('/api/ice'), {
      headers: { authorization: `Bearer ${token ?? ''}` },
      signal: AbortSignal.timeout(5000),
    });
    const { iceServers: list } = (await res.json()) as { iceServers?: unknown };
    if (!Array.isArray(list)) return STUN;
    const good = list.filter(
      (s): s is RTCIceServer => typeof (s as RTCIceServer | null)?.urls === 'string',
    );
    return good.length > 0 ? good : STUN;
  } catch {
    return STUN;
  }
}
