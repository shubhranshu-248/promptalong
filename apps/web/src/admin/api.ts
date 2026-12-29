import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { siteUrl } from '../native';
import { realtimeConfig } from '../realtime/config';

export type Row = Record<string, unknown>;
export type Reply<T> = ({ ok: true } & T) | { ok: false; reason: string };

export type SignIn = 'ok' | 'code' | 'wrong' | 'not-admin' | 'offline';

/**
 * The admin panel's own connection. The admin signs in with e-mail and password, separately from
 * the anonymous id a browser uses in rooms, and is signed out when the browser tab closes. What an
 * admin may do is decided by the database for every single call (is_admin), never here.
 */
export interface AdminApi {
  /** already signed in from before a reload */
  restore(): Promise<SignIn>;
  signIn(email: string, password: string): Promise<SignIn>;
  /** the 6-digit code of two-step sign-in */
  code(code: string): Promise<SignIn>;
  signOut(): Promise<void>;
  call<T>(fn: string, args?: Row): Promise<Reply<T>>;
  /** builds the site again, so new legal texts reach the public pages */
  rebuild(): Promise<'started' | 'not-set-up' | 'failed'>;
  account: {
    email(): Promise<string>;
    changePassword(password: string): Promise<string | null>;
    twoStep(): Promise<{ id: string } | null>;
    startTwoStep(): Promise<{ id: string; qr: string; secret: string } | null>;
    finishTwoStep(id: string, code: string): Promise<boolean>;
    removeTwoStep(id: string): Promise<boolean>;
  } | null;
}

class SupabaseAdmin implements AdminApi {
  private client: Promise<SupabaseClient> | null = null;
  constructor(
    private readonly url: string,
    private readonly key: string,
  ) {}

  private db(): Promise<SupabaseClient> {
    this.client ??= import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(this.url, this.key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storageKey: 'promptalong:admin',
          storage: window.sessionStorage,
        },
      }),
    );
    return this.client;
  }

  private async check(): Promise<SignIn> {
    const { auth } = await this.db();
    const level = await auth.mfa.getAuthenticatorAssuranceLevel();
    if (level.data?.nextLevel === 'aal2' && level.data.currentLevel !== 'aal2') return 'code';
    const me = await this.call('admin_me');
    if (me.ok) return 'ok';
    if (me.reason === 'offline') return 'offline';
    await auth.signOut({ scope: 'local' });
    return 'not-admin';
  }

  async restore(): Promise<SignIn> {
    const { data } = await (await this.db()).auth.getSession();
    return data.session ? this.check() : 'wrong';
  }

  async signIn(email: string, password: string): Promise<SignIn> {
    const res = await (await this.db()).auth.signInWithPassword({ email, password });
    if (res.error) return res.error.status ? 'wrong' : 'offline';
    return this.check();
  }

  async code(code: string): Promise<SignIn> {
    const { auth } = await this.db();
    const factor = (await auth.mfa.listFactors()).data?.totp[0];
    if (!factor) return 'wrong';
    const res = await auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    return res.error ? 'wrong' : this.check();
  }

  async signOut(): Promise<void> {
    await (await this.db()).auth.signOut({ scope: 'local' });
  }

  async call<T>(fn: string, args: Row = {}): Promise<Reply<T>> {
    try {
      const res = await (await this.db()).rpc(fn, args);
      if (res.error) return { ok: false, reason: res.error.code ? 'error' : 'offline' };
      return res.data as Reply<T>;
    } catch {
      return { ok: false, reason: 'offline' };
    }
  }

  async rebuild(): Promise<'started' | 'not-set-up' | 'failed'> {
    const { data } = await (await this.db()).auth.getSession();
    try {
      const res = await fetch(siteUrl('/api/rebuild'), {
        method: 'POST',
        headers: { authorization: `Bearer ${data.session?.access_token ?? ''}` },
      });
      return res.ok ? 'started' : res.status === 501 ? 'not-set-up' : 'failed';
    } catch {
      return 'failed';
    }
  }

  readonly account = {
    email: async () => (await (await this.db()).auth.getUser()).data.user?.email ?? '',
    changePassword: async (password: string) =>
      (await (await this.db()).auth.updateUser({ password })).error?.message ?? null,
    twoStep: async () => {
      const f = (await (await this.db()).auth.mfa.listFactors()).data?.totp[0];
      return f ? { id: f.id } : null;
    },
    startTwoStep: async () => {
      const { mfa } = (await this.db()).auth;
      // one that was started before and never finished is in the way
      for (const f of (await mfa.listFactors()).data?.all ?? []) {
        if (f.status === 'unverified') await mfa.unenroll({ factorId: f.id });
      }
      const res = await mfa.enroll({ factorType: 'totp', friendlyName: 'Admin panel' });
      if (res.error) return null;
      return { id: res.data.id, qr: res.data.totp.qr_code, secret: res.data.totp.secret };
    },
    finishTwoStep: async (id: string, code: string) =>
      !(await (await this.db()).auth.mfa.challengeAndVerify({ factorId: id, code })).error,
    removeTwoStep: async (id: string) =>
      !(await (await this.db()).auth.mfa.unenroll({ factorId: id })).error,
  };
}

/** Development and tests: the same calls to the local relay, which has no admin functions itself. */
class RelayAdmin implements AdminApi {
  readonly account = null;
  constructor(private readonly url: string) {}
  restore(): Promise<SignIn> {
    return Promise.resolve('wrong');
  }
  async signIn(email: string, password: string): Promise<SignIn> {
    const me = await this.call('admin_me', { email, password });
    return me.ok ? 'ok' : 'wrong';
  }
  code(): Promise<SignIn> {
    return Promise.resolve('wrong');
  }
  signOut(): Promise<void> {
    return Promise.resolve();
  }
  async call<T>(fn: string, args: Row = {}): Promise<Reply<T>> {
    try {
      const res = await fetch(`${this.url}/api/${fn}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args),
      });
      return (await res.json()) as Reply<T>;
    } catch {
      return { ok: false, reason: 'offline' };
    }
  }
  rebuild(): Promise<'started' | 'not-set-up' | 'failed'> {
    return Promise.resolve('not-set-up');
  }
}

export function createAdminApi(): AdminApi | null {
  const c = realtimeConfig;
  if (c.mode === 'supabase' && c.supabaseUrl && c.supabaseKey) {
    return new SupabaseAdmin(c.supabaseUrl, c.supabaseKey);
  }
  if (c.mode === 'relay' && c.relayUrl) {
    return new RelayAdmin(c.relayUrl.replace(/^ws/u, 'http').replace(/\/$/u, ''));
  }
  return null;
}

export const REASONS: Record<string, string> = {
  not_admin: 'You are signed out. Load the page again and sign in.',
  offline: 'No connection. Check your internet and try again.',
  invalid: 'That is not possible (anymore). Refresh and look again.',
  changed: 'Someone saved a newer version of this page. Load it again first.',
};
export const explain = (reason: string) =>
  REASONS[reason] ?? 'The database did not answer as expected. Try again in a minute.';

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** One admin question to the database; asked again every `everyMs` while the page is visible. */
export function useAdminData<T>(api: AdminApi, fn: string, args: Row = {}, everyMs = 0): Loaded<T> {
  const key = JSON.stringify([fn, args]);
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({
    key: '',
    data: null,
    error: null,
  });
  const [round, setRound] = useState(0);
  const latest = useRef(0);
  useEffect(() => {
    const ask = () => {
      const mine = ++latest.current;
      const [name, given] = JSON.parse(key) as [string, Row];
      void api.call<T>(name, given).then((res) => {
        if (latest.current !== mine) return;
        setState((s) =>
          res.ok
            ? { key, data: res, error: null }
            : { key, data: s.key === key ? s.data : null, error: explain(res.reason) },
        );
      });
    };
    ask();
    if (!everyMs) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') ask();
    }, everyMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [api, key, everyMs, round]);
  const reload = useCallback(() => {
    setRound((r) => r + 1);
  }, []);
  return { data: state.data, error: state.error, loading: state.key !== key, reload };
}
