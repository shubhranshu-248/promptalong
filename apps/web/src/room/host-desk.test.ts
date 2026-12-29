import { MemoryHub, promptFragment, promptText, readMemory, setRoomModel } from '@promptalong/core';
import { MockProvider, ProviderError, type Provider } from '@promptalong/providers';
import type * as Y from 'yjs';
import { sessionHubFor, sessionOpen } from '../test/sessions';
import { RoomSession } from './session';

const sessions: RoomSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.stop();
});

function open(
  hub: MemoryHub,
  pid: string,
  name: string,
  at: number,
  over: { create?: 'everyone' | 'host'; provider?: Provider } = {},
) {
  const s = new RoomSession({
    code: 'K7QM2X',
    pid,
    name,
    transport: hub.createTransport(),
    sessionTransport: () => sessionHubFor(hub).createTransport(),
    prepare: over.create !== undefined,
    joinedAt: at,
    ...(over.provider ? { provider: over.provider } : {}),
    ...(over.create ? { create: { name: 'Pitch', sendPolicy: over.create } } : {}),
  });
  s.start();
  sessions.push(s);
  return s;
}

async function waitFor(check: () => boolean, ms = 4000) {
  const t = Date.now();
  while (!check()) {
    if (Date.now() - t > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const write = (doc: Y.Doc, text: string) => {
  ((promptFragment(doc).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, text);
};

/** answers at once, and remembers what it was asked */
function scripted(answer: (body: string, n: number) => string) {
  const bodies: string[] = [];
  const mock = new MockProvider();
  const provider: Provider = {
    kind: 'mock',
    available: () => Promise.resolve({ ok: true }),
    listModels: () => mock.listModels(),
    buildRequestBody: (r) => mock.buildRequestBody(r),
    async *stream(body) {
      await Promise.resolve();
      bodies.push(body);
      yield { text: answer(body, bodies.length) };
      yield { text: '', done: true };
    },
  };
  return { provider, bodies };
}

describe('one key for the room', () => {
  it("a member's Send runs in the host's browser and carries the member's name", async () => {
    const hub = new MemoryHub();
    const hosts = scripted(() => 'From the host');
    const members = scripted(() => 'never');
    const host = open(hub, 'aaaa1111', 'Aarav', 1, {
      create: 'everyone',
      provider: hosts.provider,
    });
    const member = open(hub, 'bbbb2222', 'Meera', 2, { provider: members.provider });
    await waitFor(() => member.getSnapshot().people.length === 2);
    const [sh, sm] = await Promise.all([sessionOpen(host), sessionOpen(member)]);
    write(sm.doc, 'Plan the demo');
    const res = await member.send(sm);
    expect(res.ok).toBe(true);
    await waitFor(() => sm.getSnapshot().turns[0]?.status === 'done');
    expect(sm.getSnapshot().turns[0]).toMatchObject({
      answer: 'From the host',
      sentBy: 'bbbb2222',
      senderName: 'Meera',
      prompt: { text: 'Plan the demo' },
    });
    expect(hosts.bodies).toHaveLength(1);
    expect(members.bodies).toHaveLength(0);
    await waitFor(() => promptText(sm.doc) === '' && sm.doc.getMap('asks').size === 0);
    expect(sh.getSnapshot().lock).toBeNull();
  });

  it('refuses when only the host may send, and says when the host has no model', async () => {
    const hub = new MemoryHub();
    const host = open(hub, 'aaaa1111', 'Aarav', 1, { create: 'host' });
    const member = open(hub, 'bbbb2222', 'Meera', 2);
    await waitFor(() => member.getSnapshot().people.length === 2);
    const sm = await sessionOpen(member);
    write(sm.doc, 'Hi');
    expect(await member.send(sm)).toMatchObject({ ok: false, reason: 'not-allowed' });

    const hub2 = new MemoryHub();
    const host2 = open(hub2, 'aaaa1111', 'Aarav', 1, { create: 'everyone' });
    const member2 = open(hub2, 'bbbb2222', 'Meera', 2);
    await waitFor(() => member2.getSnapshot().people.length === 2);
    const [sh2, sm2] = await Promise.all([sessionOpen(host2), sessionOpen(member2)]);
    setRoomModel(sh2.doc, { kind: 'byok', endpoint: 'groq', model: 'some-model' });
    await waitFor(() => sm2.getSnapshot().model.kind === 'byok');
    write(sm2.doc, 'Hi');
    expect(await member2.send(sm2)).toMatchObject({ ok: false, reason: 'no-model' });
    expect(sm2.getSnapshot().turns).toHaveLength(0);
    expect(promptText(sm2.doc)).toBe('Hi');
    expect(host.isHost() && host2.isHost()).toBe(true);
  });

  it('two people press Send at once: one turn, and the other hears who was first', async () => {
    const hub = new MemoryHub();
    const model = scripted(() => 'ok');
    const host = open(hub, 'aaaa1111', 'Aarav', 1, {
      create: 'everyone',
      provider: model.provider,
    });
    const b = open(hub, 'bbbb2222', 'Meera', 2);
    const c = open(hub, 'cccc3333', 'Kabir', 3);
    await waitFor(() => [host, b, c].every((s) => s.getSnapshot().people.length === 3));
    const [sb, sc] = await Promise.all([sessionOpen(b), sessionOpen(c)]);
    write(sb.doc, 'Once');
    await waitFor(() => promptText(sc.doc) === 'Once');
    const results = await Promise.all([b.send(sb), c.send(sc)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    await waitFor(() => sb.getSnapshot().turns[0]?.status === 'done');
    expect(model.bodies).toHaveLength(1);
  });
});

describe('long conversations', () => {
  it('learns a smaller limit from the provider and answers anyway', async () => {
    const hub = new MemoryHub();
    const model = scripted((_b, n) => {
      if (n === 1) throw new ProviderError('too-long', 'Limit 8000', 413, 8000);
      return 'fits';
    });
    const host = open(hub, 'aaaa1111', 'Aarav', 1, {
      create: 'everyone',
      provider: model.provider,
    });
    const s = await sessionOpen(host);
    setRoomModel(s.doc, { kind: 'byok', endpoint: 'groq', model: 'openai/gpt-oss-20b' });
    write(s.doc, 'Hello');
    expect((await host.send(s)).ok).toBe(true);
    await waitFor(() => s.getSnapshot().turns[0]?.status === 'done');
    expect(s.getSnapshot().turns[0]?.answer).toBe('fits');
    expect(s.getSnapshot().model.window).toBe(8000);
  });

  it('writes notes on the older turns, and the next request carries them', async () => {
    const hub = new MemoryHub();
    const model = scripted((body) =>
      body.includes('You keep the notes') ? 'They agreed on blue.' : 'word '.repeat(700),
    );
    const host = open(hub, 'aaaa1111', 'Aarav', 1, {
      create: 'everyone',
      provider: model.provider,
    });
    const s = await sessionOpen(host);
    setRoomModel(s.doc, { kind: 'byok', endpoint: 'groq', model: 'm', window: 8000 });
    for (let i = 0; i < 9; i++) {
      write(s.doc, `Question ${String(i)}`);
      expect((await host.send(s)).ok).toBe(true);
      await waitFor(
        () =>
          s.getSnapshot().turns.length === i + 1 &&
          s.getSnapshot().turns.every((t) => t.status === 'done'),
      );
      await new Promise((r) => setTimeout(r, 30));
    }
    await waitFor(() => readMemory(s.doc) !== null);
    write(s.doc, 'And now?');
    await host.send(s);
    await waitFor(() => s.getSnapshot().turns.length === 10);
    const asked = model.bodies.filter((b) => b.includes('And now?')).at(-1) ?? '';
    expect(asked).toContain('They agreed on blue.');
  });
});
