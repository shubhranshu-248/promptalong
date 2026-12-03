import { realtimeConfig } from '../realtime/config';

export interface PublicStats {
  roomsOpenNow: number;
  peopleNow: number;
  roomsThisWeek: number;
  promptsThisWeek: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * The home page's live numbers (counts only). A plain request with the public key: no sign-in and
 * no database library on the home page. null when there is no server or it cannot be reached.
 */
export async function fetchPublicStats(signal?: AbortSignal): Promise<PublicStats | null> {
  const config = realtimeConfig;
  let res: Response;
  try {
    if (config.mode === 'supabase' && config.supabaseUrl && config.supabaseKey) {
      res = await fetch(`${config.supabaseUrl.replace(/\/$/u, '')}/rest/v1/rpc/public_stats`, {
        method: 'POST',
        headers: {
          apikey: config.supabaseKey,
          authorization: `Bearer ${config.supabaseKey}`,
          'content-type': 'application/json',
        },
        body: '{}',
        ...(signal ? { signal } : {}),
      });
    } else if (config.mode === 'relay' && config.relayUrl) {
      res = await fetch(
        `${config.relayUrl.replace(/^ws/u, 'http').replace(/\/$/u, '')}/api/public_stats`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          ...(signal ? { signal } : {}),
        },
      );
    } else {
      return null;
    }
    if (!res.ok) return null;
    const v = (await res.json()) as Record<string, unknown>;
    return {
      roomsOpenNow: num(v.rooms_open_now),
      peopleNow: num(v.people_now),
      roomsThisWeek: num(v.rooms_this_week),
      promptsThisWeek: num(v.prompts_this_week),
    };
  } catch {
    return null;
  }
}
