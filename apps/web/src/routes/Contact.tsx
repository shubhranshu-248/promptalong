import { Button, Chip, cx } from '@promptalong/ui';
import { useId, useState } from 'react';
import type { ContactInput } from '../backend/types';
import { SiteFooter } from '../components/SiteFooter';
import { SiteNav } from '../components/SiteNav';
import { PUBLIC_PAGES } from '../site/pages';
import { usePageMeta } from '../site/usePageMeta';

const EMAIL = 'shubhranshu.248@gmail.com';

const KINDS: { value: ContactInput['kind']; label: string; hint: string }[] = [
  { value: 'contact', label: 'A question or idea', hint: 'Anything about PromptAlong.' },
  {
    value: 'grievance',
    label: 'A grievance',
    hint: 'A complaint about how your data or a room was handled.',
  },
  {
    value: 'deletion',
    label: 'Delete my data',
    hint: 'Name the room code and the display name you used, and what to delete.',
  },
];

type Status = 'idle' | 'sending' | 'sent' | 'error' | 'limited' | 'offline';

/** /contact: the Contact and grievance page (DPDP Act: a Grievance Officer people can reach). */
export function Contact() {
  usePageMeta(PUBLIC_PAGES.contact);
  const ids = { name: useId(), email: useId(), message: useId() };
  const [kind, setKind] = useState<ContactInput['kind']>('contact');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [touched, setTouched] = useState(false);
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(email.trim());
  const valid = name.trim().length > 0 && emailOk && message.trim().length >= 10;
  const field =
    'w-full rounded-xl border border-border-strong bg-surface px-3.5 text-base text-text placeholder:text-text-muted';

  const submit = async () => {
    setTouched(true);
    if (!valid) return;
    setStatus('sending');
    // the database library loads only when someone actually writes to us
    const { backend } = await import('../backend');
    const res = await backend().submitContact({ kind, name, email, message });
    if (res.ok) {
      setStatus('sent');
      setMessage('');
      return;
    }
    setStatus(
      res.reason === 'offline' ? 'offline' : res.reason === 'rate-limited' ? 'limited' : 'error',
    );
  };

  return (
    <>
      <SiteNav />
      <main className="mx-auto max-w-[620px] px-4 pt-6 pb-16 md:px-8 md:pt-10">
        <Chip tone="accent">Contact</Chip>
        <h1 className="mt-3.5 text-[32px] font-bold tracking-[-0.03em] md:text-[42px]">
          Write to us
        </h1>
        <p className="mt-2.5 leading-relaxed text-text-muted">
          Questions, ideas, grievances and requests to delete your data all come here. You can also
          email{' '}
          <a href={`mailto:${EMAIL}`} className="text-accent underline">
            {EMAIL}
          </a>
          . We answer within 30 days, usually much sooner.
        </p>
        <section aria-labelledby="officer" className="mt-6 rounded-2xl border border-border p-4">
          <h2 id="officer" className="text-base font-semibold">
            Grievance Officer
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Shubhranshu Sahu, India ·{' '}
            <a href={`mailto:${EMAIL}`} className="text-accent underline">
              {EMAIL}
            </a>
          </p>
        </section>

        {status === 'sent' ? (
          <div
            className="mt-8 rounded-2xl bg-accent-soft px-4 py-4 text-sm"
            role="status"
            data-testid="contact-sent"
          >
            <b>Thank you - your message is with us.</b> We reply to {email.trim()}.
          </div>
        ) : (
          <form
            className="mt-8 flex flex-col gap-5"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <fieldset>
              <legend className="mb-2 text-sm font-medium">What is it about?</legend>
              <div className="flex flex-col gap-2">
                {KINDS.map((k) => (
                  <label
                    key={k.value}
                    className={cx(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5',
                      kind === k.value ? 'border-accent bg-accent-soft' : 'border-border',
                    )}
                  >
                    <input
                      type="radio"
                      name="kind"
                      value={k.value}
                      checked={kind === k.value}
                      onChange={() => {
                        setKind(k.value);
                      }}
                      className="mt-0.5 size-[18px] flex-none accent-[var(--c-accent)]"
                    />
                    <span>
                      <span className="block text-sm font-semibold">{k.label}</span>
                      <span className="block text-xs text-text-muted">{k.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor={ids.name} className="mb-1.5 block text-sm font-medium">
                Your name
              </label>
              <input
                id={ids.name}
                value={name}
                maxLength={80}
                autoComplete="name"
                onChange={(e) => {
                  setName(e.target.value);
                }}
                aria-invalid={touched && !name.trim() ? true : undefined}
                className={cx(field, 'h-11')}
              />
            </div>
            <div>
              <label htmlFor={ids.email} className="mb-1.5 block text-sm font-medium">
                Email for our reply
              </label>
              <input
                id={ids.email}
                type="email"
                value={email}
                maxLength={254}
                autoComplete="email"
                onChange={(e) => {
                  setEmail(e.target.value);
                }}
                aria-invalid={touched && !emailOk ? true : undefined}
                className={cx(field, 'h-11')}
              />
            </div>
            <div>
              <label htmlFor={ids.message} className="mb-1.5 block text-sm font-medium">
                Message
              </label>
              <textarea
                id={ids.message}
                value={message}
                rows={6}
                maxLength={4000}
                onChange={(e) => {
                  setMessage(e.target.value);
                }}
                aria-invalid={touched && message.trim().length < 10 ? true : undefined}
                className={cx(field, 'py-2.5')}
              />
              <p className="mt-1 text-xs text-text-muted">
                At least 10 characters. Please do not send passwords or API keys.
              </p>
            </div>
            {touched && !valid ? (
              <p className="text-sm text-danger" role="alert">
                Add your name, an email we can reply to and a message of at least 10 characters.
              </p>
            ) : null}
            {status === 'error' || status === 'limited' || status === 'offline' ? (
              <p className="text-sm text-danger" role="alert" data-testid="contact-problem">
                {status === 'limited'
                  ? 'You sent several messages in the last hour. Please email us instead.'
                  : status === 'offline'
                    ? 'You seem to be offline. Try again, or email us.'
                    : 'That did not go through. Try again, or email us.'}
              </p>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="rounded-xl"
              disabled={status === 'sending'}
              data-testid="contact-send"
            >
              {status === 'sending' ? 'Sending…' : 'Send message'}
            </Button>
          </form>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
