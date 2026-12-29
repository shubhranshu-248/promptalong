import { Button } from '@promptalong/ui';
import { useCallback, useEffect, useId, useState } from 'react';
import type { AdminApi } from './api';
import { fieldClass } from './format';
import { Panel, Section, Tag } from './ui';

/** The admin's own sign-in: password and two-step sign-in (a free authenticator app). */
export function Account({ api }: { api: AdminApi }) {
  const account = api.account;
  const ids = { password: useId(), code: useId() };
  const [email, setEmail] = useState('');
  const [factor, setFactor] = useState<{ id: string } | null | undefined>(undefined);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) return;
    const [mail, two] = await Promise.all([account.email(), account.twoStep()]);
    setEmail(mail);
    setFactor(two);
  }, [account]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the answers arrive
    void load();
  }, [load]);

  if (!account) return <p className="text-sm text-text-muted">No sign-in on this test server.</p>;
  return (
    <>
      <Section title="Your sign-in">
        <Panel>
          <p className="text-sm">
            Signed in as <b>{email || '…'}</b>. Closing this browser tab signs you out.
          </p>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void account.changePassword(password).then((problem) => {
                setNote(problem ?? 'Your password is changed.');
                if (!problem) setPassword('');
              });
            }}
          >
            <label htmlFor={ids.password} className="mb-1 block text-sm font-medium">
              New password
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id={ids.password}
                type="password"
                autoComplete="new-password"
                minLength={12}
                value={password}
                className={`${fieldClass} w-64`}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
              />
              <Button type="submit" disabled={password.length < 12}>
                Change password
              </Button>
            </div>
            <p className="mt-1 text-xs text-text-muted">At least 12 characters.</p>
          </form>
        </Panel>
      </Section>
      <Section
        title="Two-step sign-in"
        note="With it, your password alone is not enough: the panel also asks for a 6-digit code from an authenticator app on your phone (Google Authenticator, Aegis and others, all free)."
      >
        <Panel>
          {factor ? (
            <div className="flex flex-wrap items-center gap-3">
              <Tag tone="on">On</Tag>
              <Button
                onClick={() => {
                  void account.removeTwoStep(factor.id).then((ok) => {
                    setNote(ok ? 'Two-step sign-in is off.' : 'That did not work. Try again.');
                    void load();
                  });
                }}
              >
                Turn it off
              </Button>
            </div>
          ) : setup ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void account.finishTwoStep(setup.id, code.trim()).then((ok) => {
                  setNote(
                    ok ? 'Two-step sign-in is on.' : 'That code did not match. Wait for a new one.',
                  );
                  setCode('');
                  if (ok) {
                    setSetup(null);
                    void load();
                  }
                });
              }}
            >
              <img
                src={setup.qr}
                alt="Scan this with your authenticator app"
                className="size-44 rounded-lg bg-white p-2"
              />
              <p className="mt-2 text-xs break-all text-text-muted">
                Or type this into the app: <code>{setup.secret}</code>
              </p>
              <label htmlFor={ids.code} className="mt-3 mb-1 block text-sm font-medium">
                The 6-digit code it shows
              </label>
              <div className="flex gap-2">
                <input
                  id={ids.code}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  className={`${fieldClass} w-32`}
                  onChange={(e) => {
                    setCode(e.target.value);
                  }}
                />
                <Button type="submit" variant="primary" disabled={!/^\d{6}$/u.test(code.trim())}>
                  Turn it on
                </Button>
              </div>
            </form>
          ) : (
            <Button
              disabled={factor === undefined}
              onClick={() => {
                void account.startTwoStep().then((s) => {
                  setSetup(s);
                  if (!s) setNote('Two-step sign-in could not be started. Try again.');
                });
              }}
            >
              Set it up
            </Button>
          )}
        </Panel>
      </Section>
      {note ? (
        <p role="status" className="mt-4 text-sm">
          {note}
        </p>
      ) : null}
    </>
  );
}
