import * as Y from 'yjs';
import {
  CHAT_MESSAGE_MAX,
  CHAT_REACTIONS,
  chatContextItem,
  chatUnread,
  findMentions,
  listMessages,
  postMessage,
  splitMentions,
  toggleReaction,
} from './chat';
import { addContextItem, listContextWithText } from '../context/context';

function pair(): [Y.Doc, Y.Doc] {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array) => {
    Y.applyUpdate(b, u);
  });
  b.on('update', (u: Uint8Array) => {
    Y.applyUpdate(a, u);
  });
  return [a, b];
}

const thumbs = CHAT_REACTIONS[0];

describe('General chat', () => {
  it('posts messages that everyone sees in the same order', () => {
    const [a, b] = pair();
    expect(postMessage(a, { id: 'm1', authorPid: 'riya', text: '  Plan first?  ', at: 1 }).ok).toBe(
      true,
    );
    postMessage(b, { id: 'm2', authorPid: 'sam', text: 'Yes\r\n\r\n\r\nthen prompt', at: 2 });
    const list = listMessages(a);
    expect(list.map((m) => m.text)).toEqual(['Plan first?', 'Yes\n\nthen prompt']);
    expect(listMessages(b)).toEqual(list);
  });

  it('keeps both messages when two people write at the same moment', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    postMessage(a, { id: 'a1', authorPid: 'riya', text: 'one', at: 5 });
    postMessage(b, { id: 'b1', authorPid: 'sam', text: 'two', at: 5 });
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(listMessages(a).map((m) => m.id)).toEqual(listMessages(b).map((m) => m.id));
    expect(listMessages(a)).toHaveLength(2);
  });

  it('refuses empty, too long and repeated messages', () => {
    const doc = new Y.Doc();
    expect(postMessage(doc, { id: 'x', authorPid: 'p', text: '   \n ', at: 1 })).toEqual({
      ok: false,
      reason: 'empty',
    });
    expect(
      postMessage(doc, { id: 'x', authorPid: 'p', text: 'a'.repeat(CHAT_MESSAGE_MAX + 1), at: 1 }),
    ).toEqual({ ok: false, reason: 'too-long' });
    expect(
      postMessage(doc, { id: 'x', authorPid: 'p', text: 'a'.repeat(CHAT_MESSAGE_MAX), at: 1 }).ok,
    ).toBe(true);
    expect(postMessage(doc, { id: 'x', authorPid: 'p', text: 'again', at: 2 })).toEqual({
      ok: false,
      reason: 'exists',
    });
  });

  it('replies point at their message; a reply to an unknown message is a plain message', () => {
    const doc = new Y.Doc();
    postMessage(doc, { id: 'm1', authorPid: 'riya', text: 'Topic?', at: 1 });
    postMessage(doc, { id: 'm2', authorPid: 'sam', text: 'Water quality', at: 2, replyTo: 'm1' });
    postMessage(doc, { id: 'm3', authorPid: 'sam', text: 'Hm', at: 3, replyTo: 'nope' });
    const [, two, three] = listMessages(doc);
    expect(two?.replyTo).toBe('m1');
    expect(three?.replyTo).toBeNull();
  });

  it('reactions toggle per person and stay in the fixed order', () => {
    const [a, b] = pair();
    postMessage(a, { id: 'm1', authorPid: 'riya', text: 'Ship it', at: 1 });
    const party = CHAT_REACTIONS[3];
    expect(toggleReaction(a, 'm1', party, 'riya')).toBe(true);
    expect(toggleReaction(b, 'm1', thumbs, 'sam')).toBe(true);
    expect(toggleReaction(b, 'm1', thumbs, 'riya')).toBe(true);
    expect(listMessages(a)[0]?.reactions).toEqual([
      { emoji: thumbs, pids: ['riya', 'sam'] },
      { emoji: party, pids: ['riya'] },
    ]);
    expect(toggleReaction(a, 'm1', thumbs, 'sam')).toBe(false);
    expect(listMessages(b)[0]?.reactions[0]).toEqual({ emoji: thumbs, pids: ['riya'] });
    expect(toggleReaction(a, 'm1', 'x', 'sam')).toBeNull();
    expect(toggleReaction(a, 'missing', thumbs, 'sam')).toBeNull();
  });

  it('finds @mentions by name, longest name first, not inside words', () => {
    const people = [
      { pid: 'r1', name: 'Riya' },
      { pid: 'r2', name: 'Riya S' },
      { pid: 's', name: 'Sam' },
    ];
    expect(findMentions('@Riya S and @sam, see this', people)).toEqual(['r2', 's']);
    expect(findMentions('mail@Sam.com @Riya.', people)).toEqual(['r1']);
    expect(findMentions('@Samuel', people)).toEqual([]);
  });

  it('does not store a mention of the author and splits text for display', () => {
    const doc = new Y.Doc();
    const res = postMessage(doc, {
      id: 'm',
      authorPid: 'sam',
      text: '@Riya over to you @Sam',
      at: 1,
      mentions: ['r1', 'sam', 'r1'],
    });
    expect(res.ok && res.message.mentions).toEqual(['r1']);
    expect(splitMentions('@Riya over to you', [{ pid: 'r1', name: 'Riya' }])).toEqual([
      { kind: 'mention', text: '@Riya', pid: 'r1' },
      { kind: 'text', text: ' over to you' },
    ]);
  });

  it('counts unread messages from others and mentions of me', () => {
    const doc = new Y.Doc();
    postMessage(doc, { id: '1', authorPid: 'me', text: 'hi', at: 1 });
    postMessage(doc, { id: '2', authorPid: 'sam', text: 'hey @Me', at: 2, mentions: ['me'] });
    postMessage(doc, { id: '3', authorPid: 'sam', text: 'ok', at: 3 });
    const list = listMessages(doc);
    expect(chatUnread(list, 'me', 1)).toEqual({ unread: 2, mentions: 1 });
    expect(chatUnread(list, 'me', 3)).toEqual({ unread: 0, mentions: 0 });
  });

  it('"Use as context" adds the message with its author to a session', () => {
    const chat = new Y.Doc();
    const session = new Y.Doc();
    const res = postMessage(chat, {
      id: 'm1',
      authorPid: 'riya',
      text: 'Audience: first-year students.\nKeep it under 2 minutes.',
      at: 1,
    });
    if (!res.ok) throw new Error('post failed');
    const item = chatContextItem(res.message, 'Riya', { id: 'c1', ownerUid: 'sam', createdAt: 9 });
    expect(addContextItem(session, item).ok).toBe(true);
    const [stored] = listContextWithText(session);
    expect(stored?.title).toMatch(/^From General · Riya: Audience: first-year/u);
    expect(stored?.text).toBe(
      'Riya (in General): Audience: first-year students.\nKeep it under 2 minutes.',
    );
    expect(stored?.ownerUid).toBe('sam');
  });
});
