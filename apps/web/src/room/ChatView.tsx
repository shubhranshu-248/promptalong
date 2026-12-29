import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  CHAT_MESSAGE_MAX,
  CHAT_REACTIONS,
  findMentions,
  postMessage,
  splitMentions,
  toggleReaction,
  type ChatMessageView,
  type MentionCandidate,
} from '@promptalong/core';
import { cx, initials, presenceHex } from '@promptalong/ui';
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { DictateButton } from '../voice/DictateButton';
import { joinWords } from '../voice/recognizer';
import { ArrowUpIcon, CloseIcon, PaperclipIcon, ReplyIcon, SmileIcon } from './icons';
import type { SessionConn } from './session-conn';

/** Someone who can be named with @ and whose messages show with a name and colour. */
export interface ChatPerson {
  pid: string;
  name: string;
  slot: number;
}

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

function Face({ person, size = 32 }: { person: ChatPerson | undefined; size?: number }) {
  const c = presenceHex(person?.slot ?? 1);
  return (
    <span
      aria-hidden="true"
      className="inline-grid flex-none place-items-center rounded-full font-semibold leading-none"
      style={{
        width: size,
        height: size,
        fontSize: size >= 28 ? 11 : 9,
        background: c.color,
        color: c.label,
      }}
    >
      {initials(person?.name ?? '?')}
    </span>
  );
}

function MessageText({
  message,
  people,
  me,
}: {
  message: ChatMessageView;
  people: Map<string, ChatPerson>;
  me: string;
}) {
  const named: MentionCandidate[] = message.mentions
    .map((pid) => people.get(pid))
    .filter((p): p is ChatPerson => p !== undefined);
  return (
    <p className="text-[15px] leading-relaxed break-words whitespace-pre-wrap">
      {splitMentions(message.text, named).map((piece, i) =>
        piece.kind === 'mention' ? (
          <span
            key={i}
            className={cx(
              'rounded px-0.5 font-semibold',
              piece.pid === me ? 'bg-accent text-text-on-accent' : 'bg-accent-soft text-accent',
            )}
            data-testid="chat-mention"
          >
            {piece.text}
          </span>
        ) : (
          <span key={i}>{piece.text}</span>
        ),
      )}
    </p>
  );
}

function ReactionPicker({ onPick, label }: { onPick: (emoji: string) => void; label: string }) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className="grid size-8 place-items-center rounded-md text-text-muted hover:bg-surface-2 hover:text-text"
          data-testid="chat-react"
        >
          <SmileIcon />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="top"
          align="end"
          sideOffset={4}
          aria-label="Reactions"
          className="z-[60] flex gap-0.5 rounded-pill border border-border bg-surface p-1 shadow-lg"
        >
          {CHAT_REACTIONS.map((emoji) => (
            <Menu.Item
              key={emoji}
              className="grid size-9 cursor-default place-items-center rounded-full text-lg outline-none data-[highlighted]:bg-surface-2"
              onSelect={() => {
                onPick(emoji);
              }}
              data-testid="chat-reaction-option"
            >
              {emoji}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Message({
  message,
  replyTo,
  people,
  me,
  compact,
  readOnly,
  onReply,
  onReact,
  onUseAsContext,
  onJump,
}: {
  message: ChatMessageView;
  replyTo: ChatMessageView | null;
  people: Map<string, ChatPerson>;
  me: string;
  /** same person as the message before, a moment later: no name line */
  compact: boolean;
  readOnly: boolean;
  onReply: () => void;
  onReact: (emoji: string) => void;
  onUseAsContext: (() => void) | null;
  onJump: (id: string) => void;
}) {
  const author = people.get(message.authorPid);
  const name = author?.name ?? 'Someone';
  const mentionsMe = message.mentions.includes(me);
  return (
    <li
      className={cx(
        'group relative flex gap-3 rounded-xl px-3',
        compact ? 'py-0.5' : 'pt-2.5 pb-1',
        mentionsMe ? 'bg-accent-soft' : 'hover:bg-surface-2',
      )}
      data-testid="chat-message"
      data-message={message.id}
    >
      <span className="w-8 flex-none pt-0.5">{compact ? null : <Face person={author} />}</span>
      <div className="min-w-0 flex-1">
        {compact ? null : (
          <p className="flex items-baseline gap-2">
            <span className="text-sm font-semibold" data-testid="chat-author">
              {name}
              {message.authorPid === me ? (
                <span className="font-normal text-text-muted"> (you)</span>
              ) : null}
            </span>
            <time className="text-xs text-text-muted" dateTime={new Date(message.at).toISOString()}>
              {time(message.at)}
            </time>
          </p>
        )}
        {replyTo ? (
          <button
            type="button"
            onClick={() => {
              onJump(replyTo.id);
            }}
            className="mt-1 mb-0.5 flex max-w-full items-center gap-1.5 border-l-2 border-border-strong pl-2 text-left text-xs text-text-muted hover:text-text"
            data-testid="chat-reply-quote"
          >
            <span className="font-semibold">
              {people.get(replyTo.authorPid)?.name ?? 'Someone'}
            </span>
            <span className="truncate">{replyTo.text.replace(/\s+/gu, ' ')}</span>
          </button>
        ) : null}
        <MessageText message={message} people={people} me={me} />
        {message.reactions.length > 0 ? (
          <ul className="mt-1 flex flex-wrap gap-1" aria-label="Reactions">
            {message.reactions.map((r) => {
              const mine = r.pids.includes(me);
              const who = r.pids.map((pid) => people.get(pid)?.name ?? 'Someone').join(', ');
              return (
                <li key={r.emoji}>
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => {
                      onReact(r.emoji);
                    }}
                    title={who}
                    aria-label={`${r.emoji} ${String(r.pids.length)}: ${who}`}
                    aria-pressed={mine}
                    className={cx(
                      'inline-flex h-7 items-center gap-1 rounded-pill border px-2 text-sm',
                      mine
                        ? 'border-accent bg-accent-soft text-text'
                        : 'border-border bg-surface text-text-muted hover:border-border-strong',
                    )}
                    data-testid="chat-reaction"
                  >
                    <span>{r.emoji}</span>
                    <span className="text-xs font-semibold">{r.pids.length}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {readOnly ? null : (
        <div
          className="absolute -top-3 right-2 flex items-center gap-0.5 rounded-lg border border-border bg-surface p-0.5 opacity-0 shadow-sm group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 max-md:static max-md:self-start max-md:border-0 max-md:bg-transparent max-md:shadow-none"
          data-testid="chat-actions"
        >
          <button
            type="button"
            onClick={onReply}
            aria-label={`Reply to ${name}`}
            className="grid size-8 place-items-center rounded-md text-text-muted hover:bg-surface-2 hover:text-text"
            data-testid="chat-reply"
          >
            <ReplyIcon />
          </button>
          <ReactionPicker onPick={onReact} label={`React to ${name}'s message`} />
          {onUseAsContext ? (
            <button
              type="button"
              onClick={onUseAsContext}
              aria-label="Use as context"
              title="Use as context"
              className="grid size-8 place-items-center rounded-md text-text-muted hover:bg-surface-2 hover:text-text"
              data-testid="chat-use-context"
            >
              <PaperclipIcon />
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}

/** The word being typed after an "@" at the caret, if any. */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s|[([{"']/u.test(before.charAt(at - 1))) return null;
  const query = before.slice(at + 1);
  // a name has at most a couple of words; a new line ends the search
  if (query.includes('\n') || query.length > 24 || /\s\s/u.test(query)) return null;
  return { start: at, query };
}

export function ChatComposer({
  people,
  me,
  replyTo,
  replyName,
  onCancelReply,
  onSend,
  inCall,
  onDictateBusy,
}: {
  people: ChatPerson[];
  me: string;
  replyTo: ChatMessageView | null;
  replyName: string;
  onCancelReply: () => void;
  onSend: (text: string, mentions: string[]) => boolean;
  inCall: boolean;
  onDictateBusy: () => void;
}) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const others = people.filter((p) => p.pid !== me);
  const q = mentionQuery(text, caret);
  const matches = q
    ? others.filter((p) => p.name.toLowerCase().startsWith(q.query.toLowerCase())).slice(0, 6)
    : [];
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${String(Math.min(el.scrollHeight, 200))}px`;
  }, [text]);
  useEffect(() => {
    if (replyTo) area.current?.focus();
  }, [replyTo]);
  // Where the caret goes after a mention is put in: set as soon as the new text is on screen,
  // before the next key press (a later frame would move it back while someone types fast).
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = pendingCaret.current;
    if (at === null) return;
    pendingCaret.current = null;
    area.current?.setSelectionRange(at, at);
  }, [text]);
  const insertMention = (p: ChatPerson) => {
    if (!q) return;
    const next = `${text.slice(0, q.start)}@${p.name} ${text.slice(caret)}`;
    const at = q.start + p.name.length + 2;
    pendingCaret.current = at;
    setText(next);
    setCaret(at);
    setPick(0);
  };
  const send = () => {
    if (!text.trim()) return;
    if (onSend(text, findMentions(text, others))) {
      setText('');
      setCaret(0);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setPick((n) => (n + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const p = matches[Math.min(pick, matches.length - 1)];
        if (p) insertMention(p);
        return;
      }
    }
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault();
      onCancelReply();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };
  const over = text.length > CHAT_MESSAGE_MAX;
  return (
    <div className="relative mx-auto w-full max-w-[760px]">
      {matches.length > 0 ? (
        <ul
          role="listbox"
          aria-label="People to mention"
          className="absolute bottom-full left-3 z-[50] mb-2 w-[260px] rounded-xl border border-border bg-surface p-1 shadow-lg"
          data-testid="mention-picker"
        >
          {matches.map((p, i) => (
            <li key={p.pid} role="option" aria-selected={i === pick}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertMention(p);
                }}
                className={cx(
                  'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm',
                  i === pick ? 'bg-surface-2' : 'hover:bg-surface-2',
                )}
              >
                <Face person={p} size={22} />
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rounded-[24px] border border-border-strong bg-surface shadow-sm">
        {replyTo ? (
          <div
            className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-text-muted"
            data-testid="chat-replying"
          >
            <ReplyIcon />
            <span className="min-w-0 flex-1 truncate">
              Replying to <b className="font-semibold text-text">{replyName}</b>:{' '}
              {replyTo.text.replace(/\s+/gu, ' ')}
            </span>
            <button
              type="button"
              aria-label="Cancel the reply"
              onClick={onCancelReply}
              className="grid size-7 place-items-center rounded-md hover:bg-surface-2"
            >
              <CloseIcon />
            </button>
          </div>
        ) : null}
        <div className="flex items-end gap-2 py-2 pr-2 pl-4">
          <textarea
            ref={area}
            value={text}
            rows={1}
            aria-label="Message the room"
            placeholder="Message everyone… (@ to mention)"
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart);
              setPick(0);
            }}
            onSelect={(e) => {
              setCaret(e.currentTarget.selectionStart);
            }}
            onKeyDown={onKey}
            className="max-h-[200px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-relaxed text-text outline-none placeholder:text-text-muted"
            data-testid="chat-input"
          />
          <DictateButton
            inCall={inCall}
            target="your message"
            onInsert={(said) => {
              setText((t) => joinWords(t, said));
              area.current?.focus();
            }}
            onBusy={onDictateBusy}
            className="size-10"
          />
          <button
            type="button"
            onClick={send}
            disabled={!text.trim() || over}
            aria-label="Send message"
            className="grid size-10 flex-none place-items-center rounded-full bg-primary-btn-bg text-primary-btn-text disabled:opacity-40"
            data-testid="chat-send"
          >
            <ArrowUpIcon />
          </button>
        </div>
      </div>
      <p className="mt-1.5 px-3 text-center text-xs text-text-muted">
        {over
          ? `Too long: ${text.length.toLocaleString('en-US')} of ${CHAT_MESSAGE_MAX.toLocaleString('en-US')} characters.`
          : 'General is the room’s chat: no AI here. Enter sends, Shift+Enter makes a new line.'}
      </p>
    </div>
  );
}

/**
 * The General chat (ADR-013): the room talks about the plan here before anyone prompts. Messages,
 * replies, reactions and @mentions; "Use as context" copies a message into the room's own
 * session. No model, no prompt.
 */
export function ChatView({
  conn,
  messages,
  people,
  me,
  roomSession,
  readOnly,
  onOpenRoomSession,
  onUseAsContext,
  inCall,
  onDictateBusy,
}: {
  conn: SessionConn;
  messages: ChatMessageView[];
  /** everyone who can be named and shown (also people who left) */
  people: ChatPerson[];
  me: string;
  /** the room's own session (null = this person cannot open it) */
  roomSession: { id: string; name: string } | null;
  /** a closed room: read, no writing */
  readOnly: boolean;
  onOpenRoomSession: () => void;
  onUseAsContext: ((message: ChatMessageView) => void) | null;
  inCall: boolean;
  onDictateBusy: () => void;
}) {
  const byPid = useMemo(() => new Map(people.map((p) => [p.pid, p])), [people]);
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const [replyId, setReplyId] = useState<string | null>(null);
  const replyTo = replyId ? (byId.get(replyId) ?? null) : null;
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);
  const count = messages.length;
  // stay at the newest message while the person is reading the bottom (or just wrote one)
  useLayoutEffect(() => {
    const scroller = list.current?.closest('[data-scroll]');
    if (scroller && atBottom.current) scroller.scrollTop = scroller.scrollHeight;
  }, [count]);
  useEffect(() => {
    const scroller = list.current?.closest('[data-scroll]');
    if (!scroller) return;
    const onScroll = () => {
      atBottom.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
    };
  }, []);
  const jump = (id: string) => {
    const el = document.querySelector<HTMLElement>(`[data-message="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('pa-found');
    setTimeout(() => {
      el.classList.remove('pa-found');
    }, 2000);
  };
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 px-6 pt-6 pb-4 max-md:px-2">
        {messages.length === 0 ? (
          <div
            className="mx-auto flex max-w-[560px] flex-col items-center pt-[10vh] text-center max-md:pt-[6vh]"
            data-testid="chat-empty"
          >
            <h2 className="text-[28px] font-semibold tracking-[-0.03em] max-md:text-[22px]">
              Plan it here first
            </h2>
            <p className="mt-3 text-[15px] text-text-muted">
              General is the room&rsquo;s chat for everyone. There is no AI here: agree on the plan,
              then write the prompt together
              {roomSession ? (
                <>
                  {' '}
                  in <b className="font-semibold text-text">{roomSession.name}</b>
                </>
              ) : null}
              .
            </p>
            {roomSession ? (
              <button
                type="button"
                onClick={onOpenRoomSession}
                className="mt-6 inline-flex h-10 items-center rounded-pill border border-border bg-surface px-4 text-sm font-semibold hover:bg-surface-2"
                data-testid="open-room-session"
              >
                Open {roomSession.name}
              </button>
            ) : null}
          </div>
        ) : (
          <ol
            ref={list}
            className="mx-auto flex w-full max-w-[760px] flex-col"
            aria-label="Messages"
            data-testid="chat-messages"
          >
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || day(prev.at) !== day(m.at);
              const compact =
                !newDay &&
                prev.authorPid === m.authorPid &&
                m.at - prev.at < 5 * 60_000 &&
                m.replyTo === null;
              return (
                <Fragment key={m.id}>
                  {newDay ? (
                    <li
                      className="my-3 text-center text-xs font-medium text-text-muted"
                      role="separator"
                    >
                      {day(m.at)}
                    </li>
                  ) : null}
                  <Message
                    message={m}
                    replyTo={m.replyTo ? (byId.get(m.replyTo) ?? null) : null}
                    people={byPid}
                    me={me}
                    compact={compact}
                    readOnly={readOnly}
                    onReply={() => {
                      setReplyId(m.id);
                    }}
                    onReact={(emoji) => {
                      toggleReaction(conn.doc, m.id, emoji, me);
                    }}
                    onUseAsContext={
                      onUseAsContext
                        ? () => {
                            onUseAsContext(m);
                          }
                        : null
                    }
                    onJump={jump}
                  />
                </Fragment>
              );
            })}
          </ol>
        )}
      </div>
      <div
        className="sticky bottom-0 flex-none px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] max-md:px-2.5"
        style={{ background: 'linear-gradient(to top, var(--c-bg) 72%, transparent)' }}
      >
        {readOnly ? (
          <p
            className="mx-auto max-w-[760px] rounded-2xl bg-surface-2 px-4 py-3 text-center text-sm text-text-muted"
            data-testid="chat-read-only"
          >
            This room has ended. You can read and export it, but not write.
          </p>
        ) : (
          <ChatComposer
            inCall={inCall}
            onDictateBusy={onDictateBusy}
            people={people}
            me={me}
            replyTo={replyTo}
            replyName={replyTo ? (byPid.get(replyTo.authorPid)?.name ?? 'Someone') : ''}
            onCancelReply={() => {
              setReplyId(null);
            }}
            onSend={(text, mentions) => {
              const res = postMessage(conn.doc, {
                id: crypto.randomUUID(),
                authorPid: me,
                text,
                at: Date.now(),
                replyTo: replyId,
                mentions,
              });
              if (res.ok) {
                setReplyId(null);
                atBottom.current = true;
              }
              return res.ok;
            }}
          />
        )}
      </div>
    </div>
  );
}
