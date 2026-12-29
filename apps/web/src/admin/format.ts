import type { ReactNode } from 'react';

export const fmt = (n: unknown) => Number(n ?? 0).toLocaleString('en-IN');
export const bytes = (n: unknown) => {
  const v = Number(n ?? 0);
  if (v < 1024) return `${String(v)} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(0)} KB`;
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
};
export const seconds = (ms: unknown) =>
  ms === null || ms === undefined ? '–' : `${(Number(ms) / 1000).toFixed(1)} s`;
export const when = (v: unknown) =>
  typeof v === 'string'
    ? new Date(v).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '–';
export const day = (v: string) =>
  new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const fieldClass =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-text-muted';

export interface Question {
  title: string;
  text: ReactNode;
  action: string;
  /** what must be typed before the button works (steps that cannot be undone) */
  type?: string;
  run: () => Promise<string | null>;
}

/** Saves rows as a spreadsheet file (CSV). Cells that a spreadsheet would run as a formula are not. */
export function downloadCsv(name: string, rows: readonly Record<string, string | number>[]): void {
  const heads = Object.keys(rows[0] ?? {});
  const cell = (v: string | number | undefined) => {
    const raw = String(v ?? '');
    const safe = /^[=+\-@\t]/u.test(raw) && !/^-?\d+(?:\.\d+)?$/u.test(raw) ? `'${raw}` : raw;
    return /[",\n]/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const text = [heads.join(','), ...rows.map((r) => heads.map((h) => cell(r[h])).join(','))].join(
    '\r\n',
  );
  const url = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
