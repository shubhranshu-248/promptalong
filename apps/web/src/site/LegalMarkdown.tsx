import { Fragment, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { parseMarkdown, type Block, type Inline } from '../room/markdown';

/**
 * The legal pages' text (Markdown from the database). The answer reader is reused, with two
 * differences for a page of its own: "##" headings are the page's h2, and links to the site's
 * own pages ("/privacy") stay in the same tab.
 */
const LOCAL = 'https://promptalong.local';

function inline(nodes: readonly Inline[], key = ''): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${String(i)}`;
    switch (n.t) {
      case 'text':
        return <Fragment key={k}>{n.v}</Fragment>;
      case 'code':
        return (
          <code key={k} className="rounded-sm bg-surface-2 px-1 py-px font-mono text-[0.9em]">
            {n.v}
          </code>
        );
      case 'strong':
        return <strong key={k}>{inline(n.c, `${k}.`)}</strong>;
      case 'em':
        return <em key={k}>{inline(n.c, `${k}.`)}</em>;
      case 'link':
        return n.href.startsWith(`${LOCAL}/`) ? (
          <Link key={k} to={n.href.slice(LOCAL.length)} className="text-accent underline">
            {inline(n.c, `${k}.`)}
          </Link>
        ) : (
          <a
            key={k}
            href={n.href}
            rel="noopener noreferrer"
            className="text-accent underline"
            {...(n.href.startsWith('mailto:') ? {} : { target: '_blank' })}
          >
            {inline(n.c, `${k}.`)}
          </a>
        );
    }
  });
}

function block(b: Block, k: number): ReactNode {
  switch (b.t) {
    case 'p':
      return <p key={k}>{inline(b.c)}</p>;
    case 'h': {
      const Tag = b.level <= 2 ? 'h2' : 'h3';
      return (
        <Tag
          key={k}
          className={
            Tag === 'h2'
              ? 'mt-6 font-display text-xl font-bold tracking-[-0.02em]'
              : 'mt-3 text-base font-semibold'
          }
        >
          {inline(b.c)}
        </Tag>
      );
    }
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul';
      return (
        <Tag key={k} className={b.ordered ? 'list-decimal pl-6' : 'list-disc pl-6'}>
          {b.items.map((item, j) => (
            <li key={j} className="mt-1">
              {inline(item.c)}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <div key={k} className="overflow-x-auto">
          <table className="answer-table w-full border-collapse text-sm">
            <thead>
              <tr>
                {b.head.map((cell, j) => (
                  <th key={j} style={{ textAlign: b.align[j] ?? 'left' }}>
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, j) => (
                    <td key={j} style={{ textAlign: b.align[j] ?? 'left' }}>
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'quote':
      return (
        <blockquote key={k} className="border-l-[3px] border-border pl-3 text-text-muted">
          {inline(b.c)}
        </blockquote>
      );
    case 'code':
      return (
        <pre key={k} className="overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-[13px]">
          <code>{b.v}</code>
        </pre>
      );
    case 'hr':
      return <hr key={k} className="border-border" />;
  }
}

export function LegalMarkdown({ text }: { text: string }) {
  const blocks = useMemo(
    () => parseMarkdown(text.replace(/\]\(\/(?=[a-z0-9#-]*\))/gu, `](${LOCAL}/`)),
    [text],
  );
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-relaxed">
      {blocks.map((b, k) => block(b, k))}
    </div>
  );
}
