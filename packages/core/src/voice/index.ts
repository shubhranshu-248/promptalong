import type * as Y from 'yjs';

/**
 * What was said in a session's call, written down only while the host has it switched on
 * (ADR-016). The lines live in the session's document, so only its members can read them.
 */
export const TRANSCRIPT_MAX_LINES = 3000;
const LINE_MAX = 2000;

export interface TranscriptState {
  on: boolean;
  /** the host who switched it on */
  by: string;
  at: number;
  /** 'host': the host's own provider writes it down; 'each': every speaker's own browser does */
  engine: 'host' | 'each';
}

export interface TranscriptLine {
  pid: string;
  text: string;
  at: number;
}

const state = (doc: Y.Doc) => doc.getMap('transcript');
const lines = (doc: Y.Doc) => doc.getArray<Record<string, unknown>>('transcriptLines');

export function readTranscript(doc: Y.Doc): TranscriptState | null {
  const v = state(doc).get('state') as Record<string, unknown> | undefined;
  if (typeof v?.by !== 'string' || typeof v.at !== 'number') return null;
  return { on: v.on === true, by: v.by, at: v.at, engine: v.engine === 'host' ? 'host' : 'each' };
}

export function setTranscript(doc: Y.Doc, next: TranscriptState): void {
  state(doc).set('state', { ...next });
}

export function transcriptLines(doc: Y.Doc): TranscriptLine[] {
  const out: TranscriptLine[] = [];
  for (const v of lines(doc).toArray()) {
    if (typeof v.pid === 'string' && typeof v.text === 'string' && typeof v.at === 'number') {
      out.push({ pid: v.pid, text: v.text.slice(0, LINE_MAX), at: v.at });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** False when nothing was added (no words, or the transcript is full). */
export function addTranscriptLine(doc: Y.Doc, line: TranscriptLine): boolean {
  const text = line.text.replace(/\s+/gu, ' ').trim().slice(0, LINE_MAX);
  if (!text || lines(doc).length >= TRANSCRIPT_MAX_LINES) return false;
  lines(doc).push([{ pid: line.pid, text, at: line.at }]);
  return true;
}

/** The lines as one text (one paragraph per turn of a speaker), and removes them. */
export function takeTranscript(doc: Y.Doc, nameOf: (pid: string) => string): string {
  const out: string[] = [];
  let last = '';
  for (const l of transcriptLines(doc)) {
    if (l.pid === last) out[out.length - 1] = `${out.at(-1) ?? ''} ${l.text}`;
    else out.push(`${nameOf(l.pid)}: ${l.text}`);
    last = l.pid;
  }
  const all = lines(doc);
  if (all.length > 0) all.delete(0, all.length);
  return out.join('\n');
}

export function observeTranscript(doc: Y.Doc, listener: () => void): () => void {
  state(doc).observe(listener);
  lines(doc).observe(listener);
  return () => {
    state(doc).unobserve(listener);
    lines(doc).unobserve(listener);
  };
}
