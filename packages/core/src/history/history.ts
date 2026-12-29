import type * as Y from 'yjs';
import { MAIN_BRANCH } from '../room/doc';
import { listTurns, type TurnView } from '../turns/turns';

/**
 * The room's conversation: one straight line of turns, oldest first. Each turn points at the turn
 * before it; the history is the parent chain from the newest turn. (Turns written by older
 * versions on other lines are left in the document and not shown.)
 */

/** The newest turn of the conversation (null = nothing sent yet). */
export function tipOf(doc: Y.Doc, turns = listTurns(doc)): string | null {
  return turns.filter((t) => t.branchId === MAIN_BRANCH).at(-1)?.id ?? null;
}

/** The conversation, oldest first: the parent chain from the newest turn. */
export function conversation(doc: Y.Doc, turns = listTurns(doc)): TurnView[] {
  const byId = new Map(turns.map((t) => [t.id, t]));
  const out: TurnView[] = [];
  const seen = new Set<string>();
  let id = tipOf(doc, turns);
  while (id && !seen.has(id)) {
    seen.add(id);
    const t = byId.get(id);
    if (!t) break;
    out.push(t);
    id = t.parentId;
  }
  return out.reverse();
}

/**
 * The finished turns the model receives before the new prompt, oldest first. A comparison (the
 * same prompt answered by a second model) is not part of the history: the first answer is.
 * `before` stops at a turn (a comparison is sent with the history its turn had).
 */
export function historyEntries(
  doc: Y.Doc,
  before?: string,
): { turnId: string; prompt: string; answer: string }[] {
  const out: { turnId: string; prompt: string; answer: string }[] = [];
  for (const t of conversation(doc)) {
    if (t.id === before) break;
    if (t.compareOf) continue;
    if (t.status === 'streaming' || t.status === 'failed') continue;
    if (t.answer.trim().length === 0) continue;
    out.push({ turnId: t.id, prompt: t.prompt.text, answer: t.answer });
  }
  return out;
}

/** The same history as chat messages: earlier prompts and answers with text. */
export function historyMessages(doc: Y.Doc): { role: 'user' | 'assistant'; content: string }[] {
  return historyEntries(doc).flatMap((t) => [
    { role: 'user' as const, content: t.prompt },
    { role: 'assistant' as const, content: t.answer },
  ]);
}

/** Short labels in order: T1, T2, T3… (a comparison of T2 is T2b) */
export function turnLabels(doc: Y.Doc, path = conversation(doc)): Map<string, string> {
  const labels = new Map<string, string>();
  let n = 0;
  for (const t of path) {
    const of = t.compareOf ? labels.get(t.compareOf) : undefined;
    if (of) {
      labels.set(t.id, `${of}b`);
      continue;
    }
    n += 1;
    labels.set(t.id, `T${String(n)}`);
  }
  return labels;
}
