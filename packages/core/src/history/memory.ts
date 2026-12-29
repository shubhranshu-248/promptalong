import type * as Y from 'yjs';
import type { HistoryEntry } from './fit';

/**
 * Room memory: when a conversation outgrows the model, the host's browser asks the model to write
 * the older turns up as notes. From then on a request carries the notes plus the recent turns in
 * full, so a conversation can go on for as long as people like. The notes are part of the session:
 * the context panel shows them and they are in the exact request.
 */
export interface SessionMemory {
  text: string;
  /** the last turn the notes cover */
  upTo: string;
  /** how many turns they cover */
  turns: number;
  at: number;
}

export const MEMORY_FIELD = 'memory';
export const MEMORY_TEXT_MAX = 24_000;
/** turns that stay out of the notes: they are sent word for word */
export const MEMORY_KEEP = 4;
/** notes are written once the history fills this share of the space it has */
export const MEMORY_START = 0.55;

export function readMemory(doc: Y.Doc): SessionMemory | null {
  const v = doc.getMap(MEMORY_FIELD).get('current') as Record<string, unknown> | undefined;
  if (typeof v !== 'object') return null;
  if (typeof v.text !== 'string' || typeof v.upTo !== 'string' || !v.text.trim()) return null;
  return {
    text: v.text.slice(0, MEMORY_TEXT_MAX),
    upTo: v.upTo.slice(0, 64),
    turns: typeof v.turns === 'number' && v.turns > 0 ? Math.floor(v.turns) : 1,
    at: typeof v.at === 'number' ? v.at : 0,
  };
}

export function writeMemory(doc: Y.Doc, memory: SessionMemory): void {
  doc
    .getMap(MEMORY_FIELD)
    .set('current', { ...memory, text: memory.text.trim().slice(0, MEMORY_TEXT_MAX) });
}

export function memoryBlock(memory: SessionMemory): string {
  return `[notes on the earlier conversation: ${String(memory.turns)} turns, written by the model]\n${memory.text}`;
}

/** The turns after the ones the notes cover (null = the notes belong to another conversation). */
export function afterMemory(
  history: readonly HistoryEntry[],
  memory: SessionMemory,
): HistoryEntry[] | null {
  const at = history.findIndex((e) => e.turnId === memory.upTo);
  return at < 0 ? null : history.slice(at + 1);
}

export interface MemoryJob {
  messages: { role: 'system' | 'user'; content: string }[];
  upTo: string;
  turns: number;
}

const INSTRUCTIONS = `You keep the notes of a long conversation between a group of people and an assistant. Write the notes the assistant needs to carry on as if it remembered everything: goals, decisions and their reasons, facts, names, numbers, preferences, code or text that was agreed on (word for word where the wording matters), and what is still open. Leave out greetings and anything that was replaced later. Use the language of the conversation. Write only the notes, as short plain lines.`;

/**
 * The request that brings the notes up to date, or null when there is nothing to do yet.
 * `space` = characters the history may take in a request.
 */
export function memoryJob(
  history: readonly HistoryEntry[],
  memory: SessionMemory | null,
  space: number,
): MemoryJob | null {
  const covered = memory ? afterMemory(history, memory) : null;
  const open = covered ?? history;
  const chars = open.reduce((n, e) => n + e.prompt.length + e.answer.length, 0);
  if (chars < space * MEMORY_START || open.length <= MEMORY_KEEP) return null;
  // what one request can hold: the notes so far and the oldest open turns
  const known = covered && memory ? memory.text : '';
  let budget = Math.max(2000, space * 0.8 - known.length);
  const take: HistoryEntry[] = [];
  for (const e of open.slice(0, -MEMORY_KEEP)) {
    const size = e.prompt.length + e.answer.length;
    if (take.length > 0 && size > budget) break;
    take.push(e);
    budget -= size;
  }
  const last = take.at(-1);
  if (!last) return null;
  const cut = (text: string) => {
    const max = Math.max(1000, Math.floor(space * 0.35));
    return text.length > max ? `${text.slice(0, max)} […]` : text;
  };
  const turns = take
    .map((e) => `People: ${cut(e.prompt)}\nAssistant: ${cut(e.answer)}`)
    .join('\n\n');
  return {
    upTo: last.turnId,
    turns: (covered && memory ? memory.turns : 0) + take.length,
    messages: [
      { role: 'system', content: INSTRUCTIONS },
      {
        role: 'user',
        content: `${known ? `Notes so far:\n${known}\n\n` : ''}Conversation to add:\n${turns}\n\nWrite the complete, updated notes.`,
      },
    ],
  };
}
