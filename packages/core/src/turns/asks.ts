import type * as Y from 'yjs';
import type { Span } from '../provenance/spans';

/**
 * Only the host has the key (or the model), so everyone's Send runs in the host's browser: the
 * person who presses Send writes an "ask" into the session, the host's page answers it, and the
 * answer reaches everyone the way answers always do. An ask is gone as soon as it is taken.
 */
export type AskKind = 'prompt' | 'again';
export type AskRefusal = 'busy' | 'empty' | 'not-allowed' | 'no-model' | 'failed';

export interface Ask {
  id: string;
  kind: AskKind;
  by: string;
  name: string;
  at: number;
  /** 'again': the prompt to answer once more, with its authors */
  text?: string;
  spans?: Span[];
  refused?: AskRefusal;
  /** the name of whoever was first */
  holder?: string;
}

export const ASKS_FIELD = 'asks';
/** an ask nobody took for this long is dropped (the person asking has given up by then) */
export const ASK_MAX_AGE_MS = 30_000;
const REFUSALS = new Set<string>(['busy', 'empty', 'not-allowed', 'no-model', 'failed']);

export function asksMap(doc: Y.Doc): Y.Map<Record<string, unknown>> {
  return doc.getMap<Record<string, unknown>>(ASKS_FIELD);
}

export function readAsk(doc: Y.Doc, id: string): Ask | null {
  const v = asksMap(doc).get(id);
  if (typeof v !== 'object') return null;
  if (v.kind !== 'prompt' && v.kind !== 'again') return null;
  if (typeof v.by !== 'string' || typeof v.at !== 'number') return null;
  const spans: Span[] = [];
  if (Array.isArray(v.spans)) {
    for (const s of v.spans.slice(0, 2000) as Record<string, unknown>[]) {
      if (typeof s.from === 'number' && typeof s.to === 'number' && typeof s.uid === 'string') {
        spans.push({ from: s.from, to: s.to, uid: s.uid.slice(0, 64) });
      }
    }
  }
  return {
    id,
    kind: v.kind,
    by: v.by.slice(0, 64),
    name: typeof v.name === 'string' ? v.name.slice(0, 24) : '',
    at: v.at,
    ...(typeof v.text === 'string' ? { text: v.text.slice(0, 1_000_000), spans } : {}),
    ...(typeof v.refused === 'string' && REFUSALS.has(v.refused)
      ? { refused: v.refused as AskRefusal }
      : {}),
    ...(typeof v.holder === 'string' ? { holder: v.holder.slice(0, 24) } : {}),
  };
}

export function openAsks(doc: Y.Doc): Ask[] {
  return [...asksMap(doc).keys()]
    .map((id) => readAsk(doc, id))
    .filter((a): a is Ask => a !== null && a.refused === undefined)
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

export function writeAsk(doc: Y.Doc, ask: Omit<Ask, 'refused' | 'holder'>): void {
  const { id, ...rest } = ask;
  asksMap(doc).set(id, { ...rest });
}

export function refuseAsk(doc: Y.Doc, ask: Ask, refused: AskRefusal, holder?: string): void {
  asksMap(doc).set(ask.id, {
    kind: ask.kind,
    by: ask.by,
    name: ask.name,
    at: ask.at,
    refused,
    ...(holder ? { holder } : {}),
  });
}

export function dropAsk(doc: Y.Doc, id: string): void {
  if (asksMap(doc).has(id)) asksMap(doc).delete(id);
}
