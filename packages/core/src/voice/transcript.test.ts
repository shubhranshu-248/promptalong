import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  addTranscriptLine,
  readTranscript,
  setTranscript,
  takeTranscript,
  transcriptLines,
} from './index';

describe('call transcript', () => {
  it('joins what one person said in a row, in the order it was said, and is empty after', () => {
    const doc = new Y.Doc();
    addTranscriptLine(doc, { pid: 'b', text: 'theek hai', at: 3 });
    addTranscriptLine(doc, { pid: 'a', text: ' hello  everyone ', at: 1 });
    addTranscriptLine(doc, { pid: 'a', text: 'shuru karte hain', at: 2 });
    expect(addTranscriptLine(doc, { pid: 'a', text: '   ', at: 4 })).toBe(false);
    expect(takeTranscript(doc, (p) => p.toUpperCase())).toBe(
      'A: hello everyone shuru karte hain\nB: theek hai',
    );
    expect(transcriptLines(doc)).toEqual([]);
  });

  it('reads only a well-formed state', () => {
    const doc = new Y.Doc();
    expect(readTranscript(doc)).toBeNull();
    doc.getMap('transcript').set('state', { on: true });
    expect(readTranscript(doc)).toBeNull();
    setTranscript(doc, { on: true, by: 'a', at: 5, engine: 'host' });
    expect(readTranscript(doc)).toEqual({ on: true, by: 'a', at: 5, engine: 'host' });
  });
});
