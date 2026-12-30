import { Button, LogoMark, cx } from '@promptalong/ui';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { ThemeToggle } from '../components/ThemeToggle';
import { Account } from './Account';
import { createAdminApi, type AdminApi, type SignIn } from './api';
import { Errors, History, Inbox, Reports } from './Inbox';
import { Models, Overview } from './Overview';
import { People, Rooms } from './Rooms';
import { HomeContent, LegalEditor, Switches } from './Settings';
import { fieldClass } from './format';

const TABS: {
  id: string;
  label: string;
  view: (api: AdminApi, go: (tab: string) => void) => ReactNode;
}[] = [
  { id: 'overview', label: 'Overview', view: (api, go) => <Overview api={api} go={go} /> },
  { id: 'models', label: 'Models and speed', view: (api) => <Models api={api} /> },
  { id: 'rooms', label: 'Rooms', view: (api) => <Rooms api={api} /> },
  { id: 'people', label: 'People and blocks', view: (api) => <People api={api} /> },
  { id: 'reports', label: 'Reports', view: (api) => <Reports api={api} /> },
  { id: 'inbox', label: 'Inbox', view: (api) => <Inbox api={api} /> },
  { id: 'errors', label: 'Errors', view: (api) => <Errors api={api} /> },
  { id: 'switches', label: 'Switches and limits', view: (api) => <Switches api={api} /> },
  { id: 'content', label: 'Site content', view: (api) => <HomeContent api={api} /> },
  { id: 'legal', label: 'Legal pages', view: (api) => <LegalEditor api={api} /> },
  { id: 'history', label: 'History', view: (api) => <History api={api} /> },
  { id: 'account', label: 'Your account', view: (api) => <Account api={api} /> },
];

/** The admin panel (ADR-015), at a path nothing links to. */
export function AdminPage() {
  const [api] = useState(createAdminApi);
  const [state, setState] = useState<SignIn | 'loading' | 'out'>('loading');
  useEffect(() => {
    document.title = 'Control · PromptAlong';
    if (!api) return;
    let live = true;
    void api
      .restore()
      .catch(() => 'offline' as const)
      .then((s) => {
        if (live) setState(s === 'ok' || s === 'code' ? s : 'out');
      });
    return () => {
      live = false;
    };
  }, [api]);
  if (!api) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-center text-sm text-text-muted">
        This build has no server, so there is nothing to control.
      </main>
    );
  }
  if (state === 'loading') {
    return (
      <main className="grid min-h-dvh place-items-center" role="status">
        <span className="text-sm text-text-muted">Loading…</span>
      </main>
    );
  }
  if (state !== 'ok') return <Gate api={api} state={state} onState={setState} />;
  return (
    <Shell
      api={api}
      onSignOut={() => {
        void api.signOut().finally(() => {
          setState('out');
        });
      }}
    />
  );
}

const PROBLEM: Partial<Record<SignIn | 'out', string>> = {
  wrong: 'That did not match. Check it and try again.',
  'not-admin': 'That sign-in works, but it may not use this page.',
  offline: 'No connection. Check your internet and try again.',
};

function Gate({
  api,
  state,
  onState,
}: {
  api: AdminApi;
  state: SignIn | 'out';
  onState: (s: SignIn) => void;
}) {
  const ids = { email: useId(), password: useId(), code: useId() };
  const [step, setStep] = useState<'password' | 'code'>(state === 'code' ? 'code' : 'password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setProblem(null);
    const res = await (
      step === 'password' ? api.signIn(email.trim(), password) : api.code(code.trim())
    ).catch(() => 'offline' as const);
    setBusy(false);
    setPassword('');
    setCode('');
    if (res === 'ok') onState('ok');
    else if (res === 'code') setStep('code');
    else setProblem(PROBLEM[res] ?? null);
  };
  const field = `${fieldClass} mt-1 h-11 w-full text-base`;
  return (
    <main className="grid min-h-dvh place-items-center px-5">
      <form
        className="w-full max-w-[360px]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <LogoMark size={36} dot="var(--c-text)" />
        <h1 className="mt-4 mb-6 text-2xl font-bold">Sign in</h1>
        {step === 'password' ? (
          <>
            <label htmlFor={ids.email} className="text-sm font-medium">
              E-mail
            </label>
            <input
              id={ids.email}
              type="email"
              autoComplete="username"
              required
              value={email}
              className={field}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
            <label htmlFor={ids.password} className="mt-4 block text-sm font-medium">
              Password
            </label>
            <input
              id={ids.password}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              className={field}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
            />
          </>
        ) : (
          <>
            <label htmlFor={ids.code} className="text-sm font-medium">
              The 6-digit code from your authenticator app
            </label>
            <input
              id={ids.code}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              maxLength={6}
              value={code}
              className={field}
              onChange={(e) => {
                setCode(e.target.value);
              }}
            />
          </>
        )}
        {problem ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {problem}
          </p>
        ) : null}
        <Button type="submit" variant="primary" size="lg" className="mt-6 w-full" disabled={busy}>
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
      </form>
    </main>
  );
}

function Shell({ api, onSignOut }: { api: AdminApi; onSignOut: () => void }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get('tab')) ?? TABS[0];
  const go = (id: string) => {
    setParams(id === 'overview' ? {} : { tab: id });
    window.scrollTo({ top: 0 });
  };
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[220px_1fr]">
      <header className="border-border max-md:border-b md:sticky md:top-0 md:h-dvh md:border-r">
        <div className="flex items-center gap-2.5 px-4 pt-4 font-display font-bold">
          <LogoMark size={24} dot="var(--c-text)" />
          <span className="flex-1">Control</span>
          <ThemeToggle className="-my-2" />
        </div>
        <nav
          aria-label="Admin panel"
          className="flex gap-1 p-3 max-md:overflow-x-auto md:flex-col"
          data-testid="admin-nav"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={t.id === tab?.id ? 'page' : undefined}
              onClick={() => {
                go(t.id);
              }}
              className={cx(
                'min-h-10 rounded-md px-3 text-left text-sm font-medium whitespace-nowrap',
                t.id === tab?.id
                  ? 'bg-accent-soft text-accent'
                  : 'text-text-muted hover:bg-surface-2',
              )}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-10 rounded-md px-3 text-left text-sm font-medium whitespace-nowrap text-text-muted hover:bg-surface-2"
          >
            Sign out
          </button>
        </nav>
      </header>
      <main className="min-w-0 px-4 py-6 md:px-8">
        <h1 className="mb-6 text-[26px] font-bold tracking-[-0.02em]">{tab?.label}</h1>
        <div key={tab?.id}>{tab?.view(api, go)}</div>
      </main>
    </div>
  );
}
