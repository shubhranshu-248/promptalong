import { useEffect, useSyncExternalStore } from 'react';
import { realtimeConfig } from '../realtime/config';

/** What the admin panel controls on the site (public_config in the database). */
export interface SiteConfig {
  maintenance: boolean;
  maintenanceMessage: string;
  allowCreate: boolean;
  allowJoin: boolean;
  allowVoice: boolean;
  banner: { on: boolean; text: string; tone: 'info' | 'warn' };
  idleDays: number;
  keepDays: number;
  promptIdeas: string[];
  creditLine: string;
  about: string;
}

declare global {
  /** set by the build while it writes the static pages, and by the page that takes one over */
  var __PA_CONFIG__: unknown;
}

export const DEFAULT_CONFIG: SiteConfig = {
  maintenance: false,
  maintenanceMessage: '',
  allowCreate: true,
  allowJoin: true,
  allowVoice: true,
  banner: { on: false, text: '', tone: 'info' },
  idleDays: 5,
  keepDays: 30,
  promptIdeas: [],
  creditLine: '',
  about: '',
};

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const days = (v: unknown, or: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 90 ? v : or;

/** Reads the server's answer; anything missing or malformed is the standard setting. */
export function readConfig(value: unknown): SiteConfig {
  if (typeof value !== 'object' || value === null) return DEFAULT_CONFIG;
  const v = value as Record<string, unknown>;
  const b = (typeof v.banner === 'object' ? v.banner : null) as Record<string, unknown> | null;
  return {
    maintenance: v.maintenance === true,
    maintenanceMessage: text(v.maintenance_message, 300),
    allowCreate: v.allow_create !== false,
    allowJoin: v.allow_join !== false,
    allowVoice: v.allow_voice !== false,
    banner: {
      on: b?.on === true && text(b.text, 300).trim() !== '',
      text: text(b?.text, 300),
      tone: b?.tone === 'warn' ? 'warn' : 'info',
    },
    idleDays: days(v.room_idle_days, DEFAULT_CONFIG.idleDays),
    keepDays: days(v.keep_closed_days, DEFAULT_CONFIG.keepDays),
    promptIdeas: Array.isArray(v.prompt_ideas)
      ? v.prompt_ideas
          .map((x) => text(x, 160).trim())
          .filter(Boolean)
          .slice(0, 6)
      : [],
    creditLine: text(v.credit_line, 300),
    about: text(v.about, 20_000),
  };
}

let current: SiteConfig | null = null;
let loading = false;
let loadedAt = 0;
const listeners = new Set<() => void>();

/** the text the page was built with first, so taking over its HTML changes nothing */
const get = (): SiteConfig => (current ??= readConfig(globalThis.__PA_CONFIG__));

async function load(): Promise<void> {
  if (loading || Date.now() - loadedAt < 60_000) return;
  loading = true;
  try {
    const { mode, supabaseUrl, supabaseKey, relayUrl } = realtimeConfig;
    const target =
      mode === 'supabase' && supabaseUrl && supabaseKey
        ? {
            url: `${supabaseUrl.replace(/\/$/u, '')}/rest/v1/rpc/public_config`,
            headers: { apikey: supabaseKey, authorization: `Bearer ${supabaseKey}` },
          }
        : mode === 'relay' && relayUrl
          ? {
              url: `${relayUrl.replace(/^ws/u, 'http').replace(/\/$/u, '')}/api/public_config`,
              headers: {},
            }
          : null;
    if (!target) return;
    const res = await fetch(target.url, {
      method: 'POST',
      headers: { ...target.headers, 'content-type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) return;
    const next = readConfig(await res.json());
    loadedAt = Date.now();
    if (JSON.stringify(next) === JSON.stringify(get())) return;
    current = next;
    for (const l of listeners) l();
  } catch {
    // offline: the last known settings stay
  } finally {
    loading = false;
  }
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The site's settings now; asked for after the first paint and again every few minutes. */
export function useSiteConfig(): SiteConfig {
  useEffect(() => {
    const first = window.setTimeout(() => void load(), 300);
    const every = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 180_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);
  return useSyncExternalStore(subscribe, get, get);
}
