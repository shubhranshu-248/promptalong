import { describe, expect, it } from 'vitest';
import type { SessionConn } from '../room/session-conn';
import { inCall, pageOwner } from './people';
import { readSignal } from './peer';
import { joinWords } from './recognizer';
import { pieceEnds } from './transcriber';

const conn = (states: Record<string, unknown>[]) =>
  ({
    awareness: { getStates: () => new Map(states.map((s, i) => [i, s])) },
  }) as unknown as SessionConn;

describe('who is in a call', () => {
  it('lists people in the order they joined and ignores malformed states', () => {
    const c = conn([
      { voice: { id: 'b', pid: 'pb', since: 2, muted: true } },
      { voice: { id: 'a', pid: 'pa', since: 1 } },
      { voice: { id: 'x', since: 0 } },
      { user: {} },
    ]);
    expect(inCall(c).map((v) => [v.id, v.muted, v.skip])).toEqual([
      ['a', false, false],
      ['b', true, false],
    ]);
  });

  it('knows whose page sent a message, in the call or not', () => {
    const user = { pid: 'host', name: 'H', slot: 1, joinedAt: 1 };
    const c = conn([{ page: 'p1', user }, { voice: { id: 'p2', pid: 'two', since: 1 } }]);
    expect(pageOwner(c, 'p1')).toBe('host');
    expect(pageOwner(c, 'p2')).toBe('two');
    expect(pageOwner(c, 'p3')).toBeNull();
  });
});

describe('call messages', () => {
  it('reads the known ones and drops everything else', () => {
    expect(readSignal('{"k":"offer","n":1,"sdp":"v=0"}')).toEqual({ k: 'offer', n: 1, sdp: 'v=0' });
    expect(readSignal('{"k":"mute","n":4}')).toEqual({ k: 'mute' });
    for (const bad of [
      '',
      'null',
      '{"k":"offer","n":1}',
      '{"k":"ice","n":1,"c":null}',
      '{"k":"x"}',
    ]) {
      expect(readSignal(bad)).toBeNull();
    }
  });
});

describe('writing a call down', () => {
  it('cuts at pauses, waits longer after a short piece, and never records too long', () => {
    expect(pieceEnds(3000, 1000)).toBe(false);
    expect(pieceEnds(3000, 2300)).toBe(true);
    expect(pieceEnds(8000, 1000)).toBe(true);
    expect(pieceEnds(8000, 300)).toBe(false);
    expect(pieceEnds(28_000, 0)).toBe(true);
  });

  it('joins words with one space', () => {
    expect(joinWords(' kal ', ' milte hain')).toBe('kal milte hain');
    expect(joinWords('', 'a')).toBe('a');
  });
});
