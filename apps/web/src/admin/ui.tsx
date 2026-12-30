import { Button, cx } from '@promptalong/ui';
import { useId, useState, type ReactNode } from 'react';
import { DialogShell } from '../room/dialogs';
import type { Loaded } from './api';
import { day, fieldClass, fmt, type Question } from './format';

export function Section({
  title,
  note,
  actions,
  children,
}: {
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-8 first:mt-0" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-2">
        <h2 className="flex-1 font-display text-lg font-bold">{title}</h2>
        {actions}
      </div>
      {note ? <p className="-mt-1 mb-3 max-w-[720px] text-sm text-text-muted">{note}</p> : null}
      {children}
    </section>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('rounded-2xl border border-border bg-surface p-4', className)}>
      {children}
    </div>
  );
}

/** Shows an answer once it is there; an error keeps what was shown before. */
export function Wait<T>({ of, children }: { of: Loaded<T>; children: (data: T) => ReactNode }) {
  return (
    <>
      {of.error ? (
        <p
          role="alert"
          className="mb-3 rounded-xl bg-warning-bg px-4 py-3 text-sm text-warning-text"
        >
          {of.error}{' '}
          <button type="button" className="font-semibold underline" onClick={of.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {of.data ? (
        children(of.data)
      ) : of.error ? null : (
        <p className="py-6 text-sm text-text-muted" role="status">
          Loading…
        </p>
      )}
    </>
  );
}

export function Stat({
  label,
  value,
  note,
  alert,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div
      className={cx(
        'rounded-2xl border px-4 py-3',
        alert ? 'border-transparent bg-warning-bg text-warning-text' : 'border-border bg-surface',
      )}
    >
      <dt className={cx('text-xs', !alert && 'text-text-muted')}>{label}</dt>
      <dd className="m-0 mt-0.5 font-display text-2xl font-bold tracking-[-0.02em]">{value}</dd>
      {note ? <dd className={cx('m-0 text-xs', !alert && 'text-text-muted')}>{note}</dd> : null}
    </div>
  );
}

/** How much of a free limit is used; says so in words from 70 % on. */
export function Meter({
  label,
  used,
  limit,
  show,
  note,
}: {
  label: string;
  used: number;
  limit: number;
  show: (n: number) => string;
  note?: string;
}) {
  const share = Math.min(1, used / limit);
  const state = share >= 0.9 ? 'Almost full' : share >= 0.7 ? 'Getting full' : null;
  return (
    <div>
      <div className="flex items-baseline gap-3 text-sm">
        <span className="flex-1 font-medium">{label}</span>
        <span className="text-text-muted tabular-nums">
          {show(used)} of {show(limit)}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
        className="mt-1.5 h-2 overflow-hidden rounded-pill bg-surface-2"
      >
        <div
          className={cx('h-full rounded-pill', state ? 'bg-danger' : 'bg-accent')}
          style={{ width: `${String(Math.max(share * 100, used > 0 ? 1 : 0))}%` }}
        />
      </div>
      <p className="mt-1 text-xs text-text-muted">
        {state ? <b className="text-danger">⚠ {state}. </b> : null}
        {note}
      </p>
    </div>
  );
}

/** One measure per day, as thin columns; hover or arrow keys read a day. */
export function DayChart({
  title,
  days,
  value,
  show = fmt,
}: {
  title: string;
  days: { day: string }[];
  value: (i: number) => number;
  show?: (n: number) => string;
}) {
  const [at, setAt] = useState<number | null>(null);
  const values = days.map((_, i) => value(i));
  const max = Math.max(...values, 1);
  const total = values.reduce((a, b) => a + b, 0);
  const W = 600;
  const H = 120;
  const step = W / Math.max(days.length, 1);
  const width = Math.max(1, Math.min(24, step - 2));
  const chosen = at === null ? null : days[at];
  const pick = (clientX: number, box: DOMRect) => {
    const i = Math.floor(((clientX - box.left) / box.width) * days.length);
    setAt(Math.max(0, Math.min(days.length - 1, i)));
  };
  return (
    <figure className="m-0 rounded-2xl border border-border bg-surface p-4">
      <figcaption className="flex items-baseline gap-3 text-sm">
        <span className="flex-1 font-medium">{title}</span>
        <span className="text-text-muted tabular-nums" aria-live="polite">
          {chosen && at !== null
            ? `${day(chosen.day)}: ${show(values[at] ?? 0)}`
            : total === 0
              ? 'Nothing yet'
              : `Most in a day: ${show(max)}`}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${String(W)} ${String(H)}`}
        preserveAspectRatio="none"
        className="mt-3 block h-[120px] w-full touch-pan-y"
        role="img"
        aria-label={`${title}, one column per day. The table below has the numbers.`}
        tabIndex={0}
        onPointerMove={(e) => {
          pick(e.clientX, e.currentTarget.getBoundingClientRect());
        }}
        onPointerLeave={() => {
          setAt(null);
        }}
        onBlur={() => {
          setAt(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const by = e.key === 'ArrowLeft' ? -1 : 1;
          setAt((i) => Math.max(0, Math.min(days.length - 1, (i ?? days.length) + by)));
        }}
      >
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="var(--c-border)" />
        {values.map((v, i) => {
          const h = v === 0 ? 0 : Math.max(2, (v / max) * (H - 6));
          return (
            <rect
              key={days[i]?.day}
              x={i * step + (step - width) / 2}
              y={H - 1 - h}
              width={width}
              height={h}
              rx={Math.min(4, width / 3)}
              fill="var(--c-accent)"
              opacity={at === null || at === i ? 1 : 0.4}
            />
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-text-muted" aria-hidden="true">
        <span>{days[0] ? day(days[0].day) : ''}</span>
        <span>{days.length > 1 ? day(days.at(-1)?.day ?? '') : ''}</span>
      </div>
    </figure>
  );
}

export interface Column<T> {
  head: string;
  cell: (row: T) => ReactNode;
  right?: boolean;
}

export function Table<T>({
  label,
  columns,
  rows,
  rowKey,
  empty,
}: {
  label: string;
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T, i: number) => string;
  empty: string;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
        {empty}
      </p>
    );
  }
  return (
    <div
      className="overflow-x-auto rounded-2xl border border-border bg-surface"
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-text-muted">
            {columns.map((c) => (
              <th
                key={c.head}
                className={cx('px-3 py-2.5 font-medium whitespace-nowrap', c.right && 'text-right')}
              >
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className="border-b border-border last:border-0">
              {columns.map((c) => (
                <td
                  key={c.head}
                  className={cx('px-3 py-2.5 align-top', c.right && 'text-right tabular-nums')}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Tag({
  tone = 'plain',
  children,
}: {
  tone?: 'plain' | 'warn' | 'on';
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        'inline-block rounded-pill px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        tone === 'warn'
          ? 'bg-warning-bg text-warning-text'
          : tone === 'on'
            ? 'bg-accent-soft text-accent'
            : 'bg-surface-2 text-text',
      )}
    >
      {children}
    </span>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <label htmlFor={id} className="text-text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        className={fieldClass}
        onChange={(e) => {
          onChange(e.target.value as T);
        }}
      >
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}

export function Pages({
  offset,
  total,
  onChange,
}: {
  offset: number;
  total: number;
  onChange: (offset: number) => void;
}) {
  if (total <= 50) return null;
  return (
    <div className="mt-3 flex items-center gap-3 text-sm">
      <Button
        size="sm"
        disabled={offset === 0}
        onClick={() => {
          onChange(Math.max(0, offset - 50));
        }}
      >
        Newer
      </Button>
      <span className="text-text-muted">
        {fmt(offset + 1)} to {fmt(Math.min(total, offset + 50))} of {fmt(total)}
      </span>
      <Button
        size="sm"
        disabled={offset + 50 >= total}
        onClick={() => {
          onChange(offset + 50);
        }}
      >
        Older
      </Button>
    </div>
  );
}

/** Asks before anything that people in rooms will notice. `run` returns what went wrong, if it did. */
export function Confirm({ question, onClose }: { question: Question | null; onClose: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setTyped('');
    setError(null);
    onClose();
  };
  return (
    <DialogShell
      open={question !== null}
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={question?.title ?? ''}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            data-testid="admin-confirm"
            disabled={busy || (question?.type !== undefined && typed.trim() !== question.type)}
            onClick={() => {
              if (!question) return;
              setBusy(true);
              void question.run().then((problem) => {
                setBusy(false);
                if (problem) setError(problem);
                else close();
              });
            }}
          >
            {question?.action}
          </Button>
        </>
      }
    >
      <div className="text-sm">{question?.text}</div>
      {question?.type !== undefined ? (
        <div className="mt-4 text-sm">
          <label htmlFor={id}>
            Type <b>{question.type}</b> to go on
          </label>
          <input
            id={id}
            value={typed}
            autoComplete="off"
            className={`${fieldClass} mt-1 block w-full`}
            onChange={(e) => {
              setTyped(e.target.value);
            }}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </DialogShell>
  );
}
