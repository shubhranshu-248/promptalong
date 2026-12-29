import { explain, type AdminApi } from './api';
import type { Question } from './format';

export function roomQuestion(
  api: AdminApi,
  kind: 'close' | 'delete',
  room: { id: string; name: string },
  done: () => void,
): Question {
  const run = (fn: string) => async () => {
    const res = await api.call(fn, { p_room: room.id });
    if (!res.ok) return explain(res.reason);
    done();
    return null;
  };
  return kind === 'close'
    ? {
        title: `Close “${room.name}”?`,
        text: 'It becomes read-only for everyone in it, and nobody new can join. The people in it can still export it until it is deleted.',
        action: 'Close room',
        run: run('admin_close_room'),
      }
    : {
        title: `Delete “${room.name}”?`,
        text: 'The room, its sessions and everything in them are deleted now, for everyone. This cannot be undone.',
        action: 'Delete for good',
        type: 'delete',
        run: run('admin_delete_room'),
      };
}

export function banQuestion(
  api: AdminApi,
  person: { uid: string; name: string },
  days: number | null,
  reason: string,
  done: () => void,
): Question {
  return {
    title: `Block ${person.name}?`,
    text: `This browser can no longer open, start or join rooms ${days === null ? 'until you lift it' : `for ${String(days)} days`}. Someone who clears their browser data gets a new id, so this stops most people, not everyone.`,
    action: 'Block',
    run: async () => {
      const res = await api.call('admin_ban', {
        p_uid: person.uid,
        p_reason: reason,
        p_days: days,
      });
      if (!res.ok) return explain(res.reason);
      done();
      return null;
    },
  };
}

export function deleteQuestion(
  api: AdminApi,
  uid: string,
  name: string,
  done: () => void,
): Question {
  return {
    title: `Delete all data of ${name}?`,
    text: 'The rooms this person hosts are deleted for everyone in them, with everything inside. Their seats in other rooms, consent records and messages to you go too, and their browser gets a new id. What they wrote in rooms of other hosts stays until those rooms are deleted. This cannot be undone.',
    action: 'Delete data',
    type: 'delete',
    run: async () => {
      const res = await api.call('admin_delete_person', { p_uid: uid });
      if (!res.ok) return explain(res.reason);
      done();
      return null;
    },
  };
}
