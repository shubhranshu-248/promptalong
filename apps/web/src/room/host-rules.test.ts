import {
  MemoryHub,
  addContextItem,
  chatContextItem,
  listContextWithText,
  postMessage,
} from '@promptalong/core';
import { MemoryServer } from '../backend/memory-backend';
import { RoomSession } from './session';

const open = new Set<RoomSession>();
afterEach(() => {
  for (const s of open) s.stop();
  open.clear();
});

const until = async (check: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const TIMINGS = { heartbeatMs: 25, saveQuietMs: 20, saveMaxWaitMs: 60 };
const CODE = 'K7QM2X';

async function enter(world: MemoryServer, uid: string, at: number, create = false) {
  const backend = world.backendFor(uid);
  const res = create
    ? await backend.createRoom({ code: CODE, name: 'Water project' })
    : await backend.joinRoom(CODE);
  if (!res.ok) throw new Error(res.reason);
  const room = new RoomSession({
    code: CODE,
    pid: uid,
    name: uid.charAt(0).toUpperCase() + uid.slice(1),
    transport: backend.transport(),
    access: { backend, room: res.room, slot: res.slot, ...TIMINGS },
    now: () => at,
    ...(create ? { create: { name: 'Water project', sendPolicy: 'everyone' as const } } : {}),
  });
  room.start();
  open.add(room);
  return room;
}

const stored = (world: MemoryServer) => [...world.rooms.values()][0];
const hostOf = (room: RoomSession) => room.getSnapshot().settings?.hostPid;

describe('General chat and the room session', () => {
  it('every room opens with General (chat) first and a session named after the room', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    await until(() => a.getSnapshot().sessions.length === 2);
    const [general, own] = a.getSnapshot().sessions;
    expect(general).toMatchObject({ name: 'General', kind: 'chat', isDefault: true });
    expect(own).toMatchObject({ name: 'Water project', kind: 'prompt', isDefault: true });
    expect(a.getSnapshot().activeId).toBe(general?.id);
  });

  it('messages reach everyone; the others count what is new and who was named', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    const b = await enter(world, 'meera', 2);
    await until(() => b.getSnapshot().sessions.length === 2);
    const general = b.getSnapshot().sessions[0]?.id ?? '';
    const own = b.getSnapshot().sessions[1]?.id ?? '';
    b.setActive(own); // Meera is in the prompt session
    const ga = a.conn(general);
    if (!ga) throw new Error('no General');
    postMessage(ga.doc, { id: 'm1', authorPid: 'aarav', text: 'Plan: 3 slides', at: 1 });
    postMessage(ga.doc, {
      id: 'm2',
      authorPid: 'aarav',
      text: '@Meera can you write the intro?',
      at: 2,
      mentions: ['meera'],
    });
    await until(() => b.conn(general)?.getSnapshot().messages.length === 2);
    const view = () => b.getSnapshot().sessions.find((s) => s.id === general);
    await until(() => view()?.unread === 2);
    expect(view()?.mentions).toBe(1);
    b.setActive(general);
    expect(view()).toMatchObject({ unread: 0, mentions: 0 });
  });

  it('"Use as context" puts a message into the room session for everyone', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    const b = await enter(world, 'meera', 2);
    await until(() => b.getSnapshot().sessions.length === 2);
    const own = b.getSnapshot().sessions[1]?.id ?? '';
    const res = postMessage(a.conn(a.getSnapshot().sessions[0]?.id ?? '')?.doc ?? a.doc, {
      id: 'm1',
      authorPid: 'aarav',
      text: 'Audience: first-years',
      at: 1,
    });
    if (!res.ok) throw new Error('post');
    const target = b.conn(own);
    if (!target) throw new Error('no room session');
    addContextItem(
      target.doc,
      chatContextItem(res.message, 'Aarav', { id: 'c1', ownerUid: 'meera', createdAt: 5 }),
    );
    await until(() => listContextWithText(a.conn(own)?.doc ?? a.doc).length === 1);
    expect(listContextWithText(a.conn(own)?.doc ?? a.doc)[0]?.text).toBe(
      'Aarav (in General): Audience: first-years',
    );
  });
});

describe('host rules', () => {
  it('the host hands the room over and leaves; the hand-over is final', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    const b = await enter(world, 'meera', 2);
    await until(() => b.getSnapshot().sessions.length === 2);
    expect(await a.handOverAndLeave('meera')).toEqual({ ok: true });
    expect(stored(world)?.info).toMatchObject({ hostUid: 'meera', autoHostFrom: null });
    await until(() => hostOf(b) === 'meera');
  });

  it('the host drops out: after 60 s the next person is host; the host gets it back', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    const b = await enter(world, 'meera', 2);
    const c = await enter(world, 'kabir', 3);
    await until(() => c.getSnapshot().sessions.length === 2);
    expect(hostOf(b)).toBe('aarav');
    // power cut: the host's page stops without a word; a minute later...
    a.stop();
    open.delete(a);
    world.now = () => Date.now() + 61_000;
    await until(() => stored(world)?.info.hostUid === 'meera');
    expect(stored(world)?.info.autoHostFrom).toBe('aarav');
    await until(() => hostOf(c) === 'meera');
    // Aarav is back
    await enter(world, 'aarav', 1);
    expect(stored(world)?.info).toMatchObject({ hostUid: 'aarav', autoHostFrom: null });
    await until(() => hostOf(c) === 'aarav');
  });

  it('ending the room: read-only for the people in it, closed to everyone else', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    const b = await enter(world, 'meera', 2);
    await until(() => b.getSnapshot().sessions.length === 2);
    expect(await b.endRoom()).toEqual({ ok: false, reason: 'not-host' });
    expect(await a.endRoom()).toEqual({ ok: true });
    expect(a.getSnapshot().closed?.reason).toBe('ended');
    await until(() => b.getSnapshot().closed?.reason === 'ended');
    expect(await world.backendFor('newcomer').joinRoom(CODE)).toMatchObject({
      ok: false,
      reason: 'ended',
    });
    expect(await world.backendFor('meera').joinRoom(CODE)).toMatchObject({ ok: true });
    const own = b.getSnapshot().sessions[1]?.id ?? '';
    expect(await world.backendFor('meera').saveSessionSnapshot(own, new Uint8Array([1]))).toEqual({
      ok: false,
      reason: 'closed',
    });
    expect(await a.createSession('More', ['aarav'])).toEqual({ ok: false, reason: 'closed' });
  });

  it('a room unused for 4 days shows the notice; after 5 days it is closed', async () => {
    const world = new MemoryServer(new MemoryHub());
    const a = await enter(world, 'aarav', 1, true);
    await until(() => a.getSnapshot().sessions.length === 2);
    a.stop();
    open.delete(a);
    const room = stored(world);
    if (!room) throw new Error('no room');
    room.info.lastActiveAt = Date.now() - 4.5 * 24 * 3600 * 1000;
    const b = await enter(world, 'meera', 2);
    expect(b.getSnapshot().quietDays).toBe(4);
    expect(b.getSnapshot().closed).toBeNull();
    b.stop();
    open.delete(b);
    room.info.lastActiveAt = Date.now() - 6 * 24 * 3600 * 1000;
    expect(await world.backendFor('kabir').joinRoom(CODE)).toMatchObject({ reason: 'ended' });
    expect(room.info.closedReason).toBe('idle');
  });
});
