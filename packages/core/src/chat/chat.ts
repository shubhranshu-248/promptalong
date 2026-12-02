import * as Y from 'yjs';

/**
 * The General chat (ADR-013): a plain group chat for the whole room, kept in the General
 * session's own document. Messages, replies, emoji reactions and @mentions only - no editing,
 * no deleting, no model. Every message is its own map in one shared array, so two people writing
 * at the same moment both keep their message, in the same order on every device.
 */
export const CHAT_FIELD = 'chat';
export const CHAT_MESSAGE_MAX = 4000;
export const CHAT_MENTIONS_MAX = 16;

/** The fixed set of reactions (a small set keeps the row tidy on phones). */
export const CHAT_REACTIONS = [
  '\u{1F44D}', // thumbs up
  '\u{2764}\u{FE0F}', // heart
  '\u{1F602}', // laughing
  '\u{1F389}', // party
  '\u{1F914}', // thinking
  '\u{1F440}', // eyes
] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];

export interface ChatMessageView {
  id: string;
  authorPid: string;
  text: string;
  at: number;
  /** the message this one answers (null = none, or it is not in the chat) */
  replyTo: string | null;
  /** people named with @ (their participant ids) */
  mentions: string[];
  /** reaction -> who reacted, in the fixed reaction order; reactions nobody gave are left out */
  reactions: { emoji: ChatReaction; pids: string[] }[];
}

export interface NewChatMessage {
  id: string;
  authorPid: string;
  text: string;
  at: number;
  replyTo?: string | null;
  mentions?: readonly string[];
}

export type PostResult =
  { ok: true; message: ChatMessageView } | { ok: false; reason: 'empty' | 'too-long' | 'exists' };

const REACTION_SET = new Set<string>(CHAT_REACTIONS);

export function chatArray(doc: Y.Doc): Y.Array<Y.Map<unknown>> {
  return doc.getArray<Y.Map<unknown>>(CHAT_FIELD);
}

/** New lines as "\n", no blank space at either end, at most 4,000 characters. */
export function cleanChatText(text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .replace(/[^\S\n]+$/gmu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function readMessage(value: unknown): ChatMessageView | null {
  if (!(value instanceof Y.Map)) return null;
  const m = value as Y.Map<unknown>;
  const id = m.get('id');
  const authorPid = m.get('authorPid');
  const text = m.get('text');
  const at = m.get('at');
  if (typeof id !== 'string' || typeof authorPid !== 'string' || typeof at !== 'number') {
    return null;
  }
  if (typeof text !== 'string' || text.length === 0 || text.length > CHAT_MESSAGE_MAX) return null;
  const replyTo = m.get('replyTo');
  const mentions = m.get('mentions');
  const reactions = m.get('reactions');
  const byEmoji = new Map<string, string[]>();
  if (reactions instanceof Y.Map) {
    (reactions as Y.Map<unknown>).forEach((who, emoji) => {
      if (!REACTION_SET.has(emoji) || !(who instanceof Y.Map)) return;
      const pids = [...(who as Y.Map<unknown>).entries()]
        .filter(([, on]) => on === true)
        .map(([pid]) => pid.slice(0, 64))
        .sort();
      if (pids.length > 0) byEmoji.set(emoji, pids);
    });
  }
  return {
    id: id.slice(0, 64),
    authorPid: authorPid.slice(0, 64),
    text,
    at,
    replyTo: typeof replyTo === 'string' ? replyTo.slice(0, 64) : null,
    mentions: Array.isArray(mentions)
      ? [...new Set(mentions.filter((x): x is string => typeof x === 'string'))]
          .map((x) => x.slice(0, 64))
          .slice(0, CHAT_MENTIONS_MAX)
      : [],
    reactions: CHAT_REACTIONS.filter((e) => byEmoji.has(e)).map((emoji) => ({
      emoji,
      pids: byEmoji.get(emoji) ?? [],
    })),
  };
}

/** Every message, oldest first. A reply to a message that is not here shows as a plain message. */
export function listMessages(doc: Y.Doc): ChatMessageView[] {
  const out: ChatMessageView[] = [];
  const ids = new Set<string>();
  for (const value of chatArray(doc).toArray()) {
    const view = readMessage(value);
    if (!view || ids.has(view.id)) continue;
    ids.add(view.id);
    out.push(view);
  }
  return out.map((m) => (m.replyTo !== null && !ids.has(m.replyTo) ? { ...m, replyTo: null } : m));
}

export function findMessage(doc: Y.Doc, id: string): ChatMessageView | null {
  return listMessages(doc).find((m) => m.id === id) ?? null;
}

export function postMessage(doc: Y.Doc, input: NewChatMessage): PostResult {
  const text = cleanChatText(input.text);
  if (text.length === 0) return { ok: false, reason: 'empty' };
  if (text.length > CHAT_MESSAGE_MAX) return { ok: false, reason: 'too-long' };
  const arr = chatArray(doc);
  if (arr.toArray().some((m) => m instanceof Y.Map && m.get('id') === input.id)) {
    return { ok: false, reason: 'exists' };
  }
  const replyTo =
    input.replyTo && findMessage(doc, input.replyTo) !== null ? input.replyTo.slice(0, 64) : null;
  const mentions = [...new Set(input.mentions ?? [])]
    .filter((pid) => pid !== input.authorPid)
    .slice(0, CHAT_MENTIONS_MAX);
  const map = new Y.Map<unknown>();
  doc.transact(() => {
    map.set('id', input.id);
    map.set('authorPid', input.authorPid);
    map.set('text', text);
    map.set('at', input.at);
    if (replyTo) map.set('replyTo', replyTo);
    if (mentions.length > 0) map.set('mentions', mentions);
    map.set('reactions', new Y.Map<unknown>());
    arr.push([map]);
  });
  const message = readMessage(map);
  return message ? { ok: true, message } : { ok: false, reason: 'empty' };
}

/** Adds this person's reaction, or takes it back when they had given it. Returns the new state. */
export function toggleReaction(
  doc: Y.Doc,
  messageId: string,
  emoji: string,
  pid: string,
): boolean | null {
  if (!REACTION_SET.has(emoji)) return null;
  const target = chatArray(doc)
    .toArray()
    .find((m) => m instanceof Y.Map && m.get('id') === messageId);
  if (!target) return null;
  let on = false;
  doc.transact(() => {
    let reactions = target.get('reactions');
    if (!(reactions instanceof Y.Map)) {
      reactions = new Y.Map<unknown>();
      target.set('reactions', reactions);
    }
    const all = reactions as Y.Map<unknown>;
    let who = all.get(emoji);
    if (!(who instanceof Y.Map)) {
      who = new Y.Map<unknown>();
      all.set(emoji, who);
    }
    const people = who as Y.Map<unknown>;
    on = people.get(pid) !== true;
    if (on) people.set(pid, true);
    else people.delete(pid);
  });
  return on;
}

export interface MentionCandidate {
  pid: string;
  name: string;
}

/**
 * The people a text names with "@Name" (longest names first, so "@Riya S" is not read as
 * "@Riya"). A name only counts when it is followed by a space, punctuation or the end.
 */
export function findMentions(text: string, people: readonly MentionCandidate[]): string[] {
  const sorted = [...people]
    .filter((p) => p.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  const lower = text.toLowerCase();
  let i = lower.indexOf('@');
  while (i >= 0) {
    const before = i === 0 ? ' ' : lower.charAt(i - 1);
    if (/\s|[([{"']/u.test(before)) {
      for (const p of sorted) {
        const name = p.name.toLowerCase();
        if (!lower.startsWith(name, i + 1)) continue;
        const after = lower.charAt(i + 1 + name.length);
        if (after === '' || /[\s.,!?;:)\]}'"]/u.test(after)) {
          if (!found.includes(p.pid)) found.push(p.pid);
          break;
        }
      }
    }
    i = lower.indexOf('@', i + 1);
  }
  return found.slice(0, CHAT_MENTIONS_MAX);
}

/** Pieces of a message for display: plain text and "@Name" mentions of the given people. */
export type ChatPiece =
  { kind: 'text'; text: string } | { kind: 'mention'; text: string; pid: string };

export function splitMentions(text: string, mentioned: readonly MentionCandidate[]): ChatPiece[] {
  const names = [...mentioned]
    .filter((p) => p.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
  const out: ChatPiece[] = [];
  let plain = '';
  let i = 0;
  const lower = text.toLowerCase();
  while (i < text.length) {
    if (text.charAt(i) === '@') {
      const hit = names.find((p) => lower.startsWith(p.name.toLowerCase(), i + 1));
      if (hit) {
        if (plain) out.push({ kind: 'text', text: plain });
        plain = '';
        const len = 1 + hit.name.length;
        out.push({ kind: 'mention', text: text.slice(i, i + len), pid: hit.pid });
        i += len;
        continue;
      }
    }
    plain += text.charAt(i);
    i += 1;
  }
  if (plain) out.push({ kind: 'text', text: plain });
  return out;
}

/** Messages from others after `seenAt`, and how many of those name this person. */
export function chatUnread(
  messages: readonly ChatMessageView[],
  pid: string,
  seenCount: number,
): { unread: number; mentions: number } {
  const fresh = messages.slice(Math.max(0, seenCount)).filter((m) => m.authorPid !== pid);
  return { unread: fresh.length, mentions: fresh.filter((m) => m.mentions.includes(pid)).length };
}

/** What "Use as context" adds to the room's prompting session: the message with its author. */
export function chatContextItem(
  message: ChatMessageView,
  authorName: string,
  input: { id: string; ownerUid: string; createdAt: number },
): { id: string; ownerUid: string; kind: 'note'; title: string; text: string; createdAt: number } {
  const name = authorName.trim() || 'Someone';
  const first = message.text.replace(/\s+/gu, ' ').trim();
  const short = first.length > 48 ? `${first.slice(0, 47).trimEnd()}…` : first;
  return {
    id: input.id,
    ownerUid: input.ownerUid,
    kind: 'note',
    title: `From General · ${name}: ${short}`,
    text: `${name} (in General): ${message.text}`,
    createdAt: input.createdAt,
  };
}
