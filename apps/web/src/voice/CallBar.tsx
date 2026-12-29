import * as Menu from '@radix-ui/react-dropdown-menu';
import { cx, initials, presenceHex } from '@promptalong/ui';
import { useEffect, type ReactNode } from 'react';
import { MicIcon, MicOffIcon, MoreIcon, PhoneIcon } from '../room/icons';
import type { RoomSnapshot } from '../room/session';
import type { CallPerson } from './call';
import { CALL_MAX } from './people';
import { micIsExclusive } from './recognizer';
import type { Voice } from './useVoice';

const round =
  'grid size-9 flex-none place-items-center rounded-full transition-colors disabled:opacity-50';
const item =
  'flex cursor-default flex-col rounded-md px-3 py-2 text-sm font-medium outline-none data-[highlighted]:bg-surface-2';

function CallFace({
  person,
  name,
  slot,
  onHost,
}: {
  person: CallPerson;
  name: string;
  slot: number;
  onHost: { mute: () => void; remove: () => void } | null;
}) {
  const { color, label } = presenceHex(slot);
  const what =
    person.link === 'lost'
      ? 'connection lost, trying again'
      : person.link === 'connecting'
        ? 'connecting'
        : person.muted
          ? 'muted'
          : person.speaking
            ? 'speaking'
            : 'listening';
  const face = (
    <>
      <span
        className={cx(
          'relative grid size-8 place-items-center rounded-full text-[11px] font-bold transition-shadow',
          person.link !== 'on' && 'opacity-50',
        )}
        style={{
          background: color,
          color: label,
          boxShadow: person.speaking
            ? '0 0 0 2px var(--c-surface), 0 0 0 4px var(--c-accent)'
            : undefined,
        }}
        aria-hidden="true"
      >
        {initials(name)}
        {person.muted ? (
          <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-surface text-danger [&_svg]:size-3">
            <MicOffIcon />
          </span>
        ) : null}
      </span>
      <span className="sr-only">
        {person.me ? `${name} (you)` : name}: {what}
        {person.skip ? ', not in the transcript' : ''}
      </span>
    </>
  );
  const data = {
    'data-testid': 'call-person',
    'data-speaking': person.speaking,
    'data-link': person.link,
    'data-muted': person.muted,
    title: `${name}: ${what}`,
  };
  if (!onHost) return <span {...data}>{face}</span>;
  return (
    <Menu.Root>
      <Menu.Trigger className="rounded-full" {...data}>
        {face}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          sideOffset={6}
          className="z-[60] min-w-[190px] rounded-lg border border-border bg-surface p-1.5 text-text shadow-lg"
        >
          <Menu.Item className={item} disabled={person.muted} onSelect={onHost.mute}>
            Mute {name}
          </Menu.Item>
          <Menu.Item className={cx(item, 'text-danger')} onSelect={onHost.remove}>
            Take out of the call
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Bar({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="flex flex-none justify-center px-4 pt-2 max-md:px-2">
      <section
        aria-label="Voice call"
        className="flex w-full max-w-[760px] flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-3 py-2 text-sm shadow-sm"
        data-testid={testId}
      >
        {children}
      </section>
    </div>
  );
}

/** The call this person is in, or the one going on in the session they are reading. */
export function CallBar({
  voice,
  snap,
  sessionId,
  isHost,
  allowed,
}: {
  voice: Voice;
  snap: RoomSnapshot;
  sessionId: string;
  isHost: boolean;
  allowed: boolean;
}) {
  const { call, here } = voice;
  const s = voice.snap;
  const name = (pid: string) => snap.roster[pid]?.name ?? 'Someone';

  // hold to talk: the space bar, wherever nothing is being written
  const hold = s?.hold === true && s.state === 'on';
  useEffect(() => {
    if (!call || !hold) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const t = e.target as HTMLElement;
      if (
        t.closest('input, textarea, select, button, a, [contenteditable="true"], [role="menu"]')
      ) {
        return;
      }
      e.preventDefault();
      if (!e.repeat) call.setMuted(e.type === 'keyup');
    };
    const quiet = () => {
      call.setMuted(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', quiet);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', quiet);
    };
  }, [call, hold]);

  if (!call || !s) {
    if (here.length === 0 || !allowed) return null;
    const names = here.map((p) => name(p.pid));
    const full = here.length >= CALL_MAX;
    return (
      <Bar testId="call-invite">
        <span className="text-accent">
          <PhoneIcon />
        </span>
        <span className="min-w-0 flex-1 truncate">
          <b className="font-semibold">{names.slice(0, 2).join(' and ')}</b>
          {names.length > 2 ? ` and ${String(names.length - 2)} more` : ''}{' '}
          {names.length === 1 ? 'is' : 'are'} in a voice call
        </span>
        <button
          type="button"
          onClick={voice.join}
          disabled={full}
          className="h-9 rounded-pill bg-primary-btn-bg px-4 text-sm font-semibold text-primary-btn-text disabled:opacity-50"
          data-testid="call-join"
        >
          {full ? 'Full (5 of 5)' : 'Join'}
        </button>
      </Bar>
    );
  }
  if (s.state === 'joining') {
    return (
      <Bar testId="call-bar">
        <span role="status" className="flex-1 text-text-muted">
          Joining the call… Allow the microphone if your browser asks.
        </span>
        <button type="button" onClick={voice.leave} className="px-2 font-semibold">
          Cancel
        </button>
      </Bar>
    );
  }
  const elsewhere =
    call.conn.id === sessionId ? null : snap.sessions.find((x) => x.id === call.conn.id)?.name;
  const talk = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      call.setMuted(false);
    },
    onPointerUp: () => {
      call.setMuted(true);
    },
    onPointerCancel: () => {
      call.setMuted(true);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        call.setMuted(false);
      }
    },
    onKeyUp: () => {
      call.setMuted(true);
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
    },
  };
  return (
    <Bar testId="call-bar">
      <span className="flex items-center gap-2.5">
        {s.people.map((p) => (
          <CallFace
            key={p.id}
            person={p}
            name={name(p.pid)}
            slot={snap.roster[p.pid]?.slot ?? 1}
            onHost={
              isHost && !p.me
                ? {
                    mute: () => {
                      call.tell(p.id, 'mute');
                    },
                    remove: () => {
                      call.tell(p.id, 'remove');
                    },
                  }
                : null
            }
          />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate text-text-muted">
        {elsewhere
          ? `In ${elsewhere}`
          : s.people.length === 1
            ? 'Waiting for others to join'
            : null}
      </span>
      {s.hold ? (
        <button
          type="button"
          {...talk}
          className={cx(
            'h-9 touch-none rounded-pill px-4 text-sm font-semibold select-none',
            s.muted ? 'bg-surface-2 text-text' : 'bg-accent text-text-on-accent',
          )}
          data-testid="call-talk"
        >
          {s.muted ? 'Hold to talk' : 'Talking…'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            call.setMuted(!s.muted);
          }}
          aria-pressed={s.muted}
          aria-label="Mute"
          title={s.muted ? 'Unmute' : 'Mute'}
          className={cx(
            round,
            s.muted ? 'bg-surface-2 text-danger' : 'bg-surface-2 text-text hover:bg-border',
          )}
          data-testid="call-mute"
        >
          {s.muted ? <MicOffIcon /> : <MicIcon />}
        </button>
      )}
      <Menu.Root>
        <Menu.Trigger
          className={cx(round, 'bg-surface-2 text-text hover:bg-border')}
          aria-label="Call options"
          data-testid="call-options"
        >
          <MoreIcon />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content
            align="end"
            sideOffset={6}
            className="z-[60] w-[270px] rounded-lg border border-border bg-surface p-1.5 text-text shadow-lg"
          >
            <Menu.CheckboxItem
              className={item}
              checked={s.hold}
              onCheckedChange={(on) => {
                call.setHold(on);
              }}
            >
              {s.hold ? '✓ ' : ''}Hold to talk
              <span className="text-xs font-normal text-text-muted">
                Your microphone is on only while you press
              </span>
            </Menu.CheckboxItem>
            <Menu.CheckboxItem
              className={item}
              checked={s.skip}
              onCheckedChange={(on) => {
                call.setSkip(on);
              }}
            >
              {s.skip ? '✓ ' : ''}Keep me out of transcripts
              <span className="text-xs font-normal text-text-muted">
                What you say is never written down
              </span>
            </Menu.CheckboxItem>
            {isHost ? (
              <Menu.Item className={item} onSelect={voice.toggleTranscript}>
                {voice.transcript ? 'Stop and save the transcript' : 'Write a transcript'}
                <span className="text-xs font-normal text-text-muted">
                  {voice.transcript
                    ? 'It goes into the context of this session'
                    : 'Everyone in the call is told'}
                </span>
              </Menu.Item>
            ) : null}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <button
        type="button"
        onClick={voice.leave}
        aria-label="Leave the call"
        title="Leave the call"
        className={cx(round, 'bg-danger text-text-on-accent [&_svg]:rotate-[135deg]')}
        data-testid="call-leave"
      >
        <PhoneIcon />
      </button>
      {voice.transcript ? (
        <p
          role="status"
          className="flex w-full flex-wrap items-center gap-x-2 border-t border-border pt-2 text-xs"
          data-testid="transcript-banner"
        >
          <span className="size-2 rounded-full bg-danger" aria-hidden="true" />
          <b className="font-semibold">This call is being written down.</b>
          <span className="text-text-muted">
            {s.skip
              ? 'You are kept out of it.'
              : voice.transcript.engine === 'host'
                ? 'The voices go to the AI provider of the host to become text.'
                : micIsExclusive()
                  ? 'What you say is not written down: this phone cannot do that during a call.'
                  : 'Your browser turns what you say into text; it may use its maker’s online service.'}
          </span>
          {s.skip ? null : (
            <button
              type="button"
              className="font-semibold underline"
              onClick={() => {
                call.setSkip(true);
              }}
            >
              Keep me out
            </button>
          )}
        </p>
      ) : null}
    </Bar>
  );
}
