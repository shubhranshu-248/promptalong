import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { assembleRoom } from '../context/assemble';
import { MEMORY_KEEP, memoryJob, readMemory, writeMemory } from '../history/memory';
import { initSession } from '../room/doc';
import { StreamCoordinator, type SendRequest, type StreamChunkLike } from './coordinator';
import { dropAsk, openAsks, readAsk, refuseAsk, writeAsk } from './asks';
import { TurnCache, addTurn, answerText, listTurns, turnsMap } from './turns';

const provider = { kind: 'mock', model: 'm', label: 'M' };

function turn(doc: Y.Doc, id: string, at: number, prompt: string, answer: string, parent?: string) {
  const text = addTurn(doc, {
    id,
    branchId: 'main',
    parentId: parent ?? null,
    createdAt: at,
    sentBy: 'a',
    senderName: 'A',
    promptText: prompt,
    spans: [],
    provider,
    requestHash: '',
  });
  text.insert(0, answer);
  turnsMap(doc).get(id)?.set('status', 'done');
}

const settle = async (doc: Y.Doc, id: string) => {
  for (let i = 0; i < 100; i++) {
    const t = listTurns(doc).find((x) => x.id === id);
    if (t && t.status !== 'streaming' && t.requestHash) return t;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('no answer');
};

describe('asks', () => {
  it('are written, listed oldest first, refused and dropped', () => {
    const doc = new Y.Doc();
    writeAsk(doc, { id: 'b', kind: 'prompt', by: 'p2', name: 'Meera', at: 2 });
    writeAsk(doc, { id: 'a', kind: 'again', by: 'p1', name: 'Aarav', at: 1, text: 'x', spans: [] });
    expect(openAsks(doc).map((a) => a.id)).toEqual(['a', 'b']);
    const first = readAsk(doc, 'a');
    if (!first) throw new Error('ask');
    refuseAsk(doc, first, 'busy', 'Kabir');
    expect(openAsks(doc).map((a) => a.id)).toEqual(['b']);
    expect(readAsk(doc, 'a')).toMatchObject({ refused: 'busy', holder: 'Kabir' });
    dropAsk(doc, 'a');
    expect(readAsk(doc, 'a')).toBeNull();
    doc.getMap('asks').set('bad', { kind: 'evil' });
    expect(readAsk(doc, 'bad')).toBeNull();
  });
});

describe('answering for someone else', () => {
  const setup = () => {
    const doc = new Y.Doc();
    initSession(doc, 1);
    const c = new StreamCoordinator(doc, {
      pid: 'host',
      session: 's',
      name: () => 'Host',
      peers: () => 0,
      online: () => true,
      flushMs: 1,
    });
    const request = (over: Partial<SendRequest>): SendRequest => ({
      promptText: 'Hello',
      provider,
      buildBody: (messages) => JSON.stringify(messages),
      stream: async function* (): AsyncIterable<StreamChunkLike> {
        await Promise.resolve();
        yield { text: 'Hi' };
        yield { text: '', done: true, cut: true };
      },
      clearPrompt: false,
      describeError: () => ({ code: 'other', message: 'x' }),
      ...over,
    });
    return { doc, c, request };
  };

  it('names the person who pressed Send and keeps their turn id', async () => {
    const { doc, c, request } = setup();
    const res = await c.send(request({ onBehalf: { pid: 'm', name: 'Meera' }, turnId: 'ask-1' }));
    expect(res).toEqual({ ok: true, turnId: 'ask-1' });
    const t = await settle(doc, 'ask-1');
    expect(t).toMatchObject({ sentBy: 'm', senderName: 'Meera', answer: 'Hi', cut: true });
    expect(t.firstMs).toBeGreaterThanOrEqual(0);
    c.destroy();
  });

  it('builds a request the provider finds too long again, for the window it names', async () => {
    const { doc, c, request } = setup();
    let parent: string | undefined;
    for (let i = 0; i < 12; i++) {
      turn(
        doc,
        `t${String(i)}`,
        i + 1,
        `q${String(i)} ${'x'.repeat(900)}`,
        'y'.repeat(900),
        parent,
      );
      parent = `t${String(i)}`;
    }
    const sizes: number[] = [];
    const res = await c.send(
      request({
        turnId: 'new',
        refit: () => 4096,
        stream: async function* (body): AsyncIterable<StreamChunkLike> {
          await Promise.resolve();
          sizes.push(body.length);
          if (sizes.length === 1) throw new Error('too long');
          yield { text: 'ok' };
        },
      }),
    );
    expect(res.ok).toBe(true);
    const t = await settle(doc, 'new');
    expect(t.status).toBe('done');
    expect(sizes).toHaveLength(2);
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
    c.destroy();
  });
});

describe('room memory', () => {
  it('writes notes only when the conversation outgrows the space, and keeps the newest turns', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      turnId: `t${String(i)}`,
      prompt: 'p'.repeat(500),
      answer: 'a'.repeat(500),
    }));
    expect(memoryJob(history, null, 100_000)).toBeNull();
    const job = memoryJob(history, null, 9000);
    expect(job?.upTo).toBe(`t${String(10 - MEMORY_KEEP - 1)}`);
    expect(job?.turns).toBe(10 - MEMORY_KEEP);
    const next = memoryJob(
      history,
      { text: 'Notes', upTo: job?.upTo ?? '', turns: 6, at: 0 },
      9000,
    );
    expect(next).toBeNull();
  });

  it('stands for the covered turns in the request once everything no longer fits', () => {
    const doc = new Y.Doc();
    initSession(doc, 1);
    let parent: string | undefined;
    for (let i = 0; i < 8; i++) {
      turn(doc, `t${String(i)}`, i + 1, `question ${String(i)}`, 'word '.repeat(500), parent);
      parent = `t${String(i)}`;
    }
    writeMemory(doc, { text: 'They chose blue.', upTo: 't5', turns: 6, at: 1 });
    expect(readMemory(doc)?.turns).toBe(6);
    const whole = assembleRoom(doc, { prompt: 'next', contextWindow: 200_000 });
    expect(whole.segments.some((s) => s.kind === 'memory')).toBe(false);
    const small = assembleRoom(doc, { prompt: 'next', contextWindow: 4096 });
    expect(small.messages[0]?.content).toContain('They chose blue.');
    expect(small.messages.some((m) => m.content === 'question 5')).toBe(false);
    expect(small.messages.some((m) => m.content.startsWith('question 6'))).toBe(true);
    expect(small.fitted.left).toEqual([]);
  });
});

describe('turn cache', () => {
  it('keeps the views of turns that did not change', () => {
    const doc = new Y.Doc();
    const cache = new TurnCache();
    turnsMap(doc).observeDeep((events) => {
      cache.changed(events);
    });
    turn(doc, 'one', 1, 'a', 'b');
    turn(doc, 'two', 2, 'c', 'd', 'one');
    const [a, b] = listTurns(doc, cache);
    const map = turnsMap(doc).get('two');
    if (map) answerText(map)?.insert(1, '!');
    const [a2, b2] = listTurns(doc, cache);
    expect(a2).toBe(a);
    expect(b2).not.toBe(b);
    expect(b2?.answer).toBe('d!');
  });
});
