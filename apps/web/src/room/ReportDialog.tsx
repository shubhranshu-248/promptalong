import { Button } from '@promptalong/ui';
import { useId, useState } from 'react';
import type { ActionResult, ReportCategory, ReportInput } from '../backend/types';
import { DialogShell } from './dialogs';

const CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: 'abuse', label: 'Harassment or threats' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'illegal', label: 'Something illegal' },
  { value: 'spam', label: 'Spam or a scam' },
  { value: 'privacy', label: 'My private data was shared' },
  { value: 'other', label: 'Something else, such as a harmful AI answer' },
];

/** Report a room or a person in it to the site's admin. */
export function ReportDialog({
  open,
  onOpenChange,
  people,
  onReport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  people: { pid: string; name: string }[];
  onReport: (report: ReportInput) => Promise<ActionResult>;
}) {
  const ids = { about: useId(), what: useId(), text: useId() };
  const [person, setPerson] = useState('');
  const [category, setCategory] = useState<ReportCategory>('abuse');
  const [message, setMessage] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'limited' | 'error'>('idle');
  const select =
    'h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-[15px] text-text';
  const send = async () => {
    setState('sending');
    const res = await onReport({ category, message: message.trim(), person: person || undefined });
    setState(res.ok ? 'sent' : res.reason === 'rate-limited' ? 'limited' : 'error');
  };
  return (
    <DialogShell
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setState('idle');
          setMessage('');
          setPerson('');
        }
      }}
      title="Report a problem"
      footer={
        state === 'sent' ? (
          <Button
            variant="primary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Done
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={state === 'sending'}
            onClick={() => void send()}
            data-testid="report-send"
          >
            {state === 'sending' ? 'Sending…' : 'Send report'}
          </Button>
        )
      }
    >
      {state === 'sent' ? (
        <p className="text-sm" role="status" data-testid="report-sent">
          Thank you. We will look at it. The host can also remove someone right away from the people
          list.
        </p>
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-text-muted">
            We get what you write here, the name of the room and the name you pick. We cannot see
            the room&apos;s prompts, answers, chat or files, so describe what happened.
          </p>
          <div>
            <label htmlFor={ids.about} className="mb-1 block font-medium">
              About
            </label>
            <select
              id={ids.about}
              className={select}
              value={person}
              onChange={(e) => {
                setPerson(e.target.value);
              }}
            >
              <option value="">The whole room</option>
              {people.map((p) => (
                <option key={p.pid} value={p.pid}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.what} className="mb-1 block font-medium">
              What is wrong?
            </label>
            <select
              id={ids.what}
              className={select}
              value={category}
              onChange={(e) => {
                setCategory(e.target.value as ReportCategory);
              }}
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.text} className="mb-1 block font-medium">
              What happened? <span className="font-normal text-text-muted">(optional)</span>
            </label>
            <textarea
              id={ids.text}
              value={message}
              maxLength={1000}
              rows={4}
              onChange={(e) => {
                setMessage(e.target.value);
              }}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-base text-text"
            />
          </div>
          {state === 'limited' || state === 'error' ? (
            <p role="alert" className="text-danger">
              {state === 'limited'
                ? 'You sent several reports in the last hour. Try again later, or use the Contact page.'
                : 'The report did not go through. Check your connection and try again.'}
            </p>
          ) : null}
        </div>
      )}
    </DialogShell>
  );
}
