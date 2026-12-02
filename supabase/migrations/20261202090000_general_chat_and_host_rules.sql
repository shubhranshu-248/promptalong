-- General chat and host rules (ADR-013).
--
--   * Every room has two default sessions: "General" (kind 'chat': a plain group chat, no model)
--     and a session named after the room (kind 'prompt': the shared prompt). Everyone in the room
--     is in both. General cannot be renamed; the room's session can. No session can be deleted.
--     The host may add up to 24 more sessions (the two defaults are not counted).
--   * Host away for 60 seconds (power cut, lost network): the second person who joined and is
--     still here becomes host at their next heartbeat. When the person who was host comes back,
--     they get host back (rooms.auto_host_from). A hand-over by the host is final.
--   * The host can end a room: it is closed for everyone (read-only; members may still open and
--     export it), nobody new can join, and it is deleted 30 days later.
--   * A room nobody used for 5 days closes the same way (closed_reason 'idle').
--   * Older rooms: their first session becomes the room's session (renamed after the room) and a
--     new, empty General chat is added with everyone in it.

-- ---------------------------------------------------------------------------------------------
-- Rooms: closing and the automatic host pass
-- ---------------------------------------------------------------------------------------------

alter table public.rooms add column closed_at timestamptz;
alter table public.rooms add column closed_reason text
  check (closed_reason is null or closed_reason in ('ended', 'idle'));
-- who was host before the automatic pass (null after a hand-over, or once they got it back)
alter table public.rooms add column auto_host_from uuid;

-- How many days without use close a room (an admin setting later; ADR-013).
create function public.room_idle_days()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 5;
$$;

create or replace function public.room_json(p_room public.rooms)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_room.id,
    'code', p_room.code,
    'name', p_room.name,
    'host_uid', p_room.host_uid,
    'locked', p_room.locked,
    'created_at', p_room.created_at,
    'sessions_rev', p_room.sessions_rev,
    'last_active_at', p_room.last_active_at,
    'closed_at', p_room.closed_at,
    'closed_reason', p_room.closed_reason,
    'auto_host_from', p_room.auto_host_from
  );
$$;

-- Closes the room when nobody used it for room_idle_days(); returns true when it is closed.
create function public.close_if_idle(p_room uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_closed timestamptz;
begin
  update public.rooms r
  set closed_at = r.last_active_at + make_interval(days => public.room_idle_days()),
      closed_reason = 'idle',
      sessions_rev = r.sessions_rev + 1
  where r.id = p_room
    and r.closed_at is null
    and r.last_active_at < now() - make_interval(days => public.room_idle_days());
  select r.closed_at into v_closed from public.rooms r where r.id = p_room;
  return v_closed is not null;
end;
$$;

-- The room is still open (not ended, not closed for being idle).
create function public.is_room_open(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.rooms r where r.id = p_room and r.closed_at is null);
$$;

-- ---------------------------------------------------------------------------------------------
-- Sessions: kinds, two defaults per room
-- ---------------------------------------------------------------------------------------------

alter table public.sessions add column kind text not null default 'prompt'
  check (kind in ('chat', 'prompt'));

drop index public.sessions_one_default_idx;
create unique index sessions_default_kind_idx on public.sessions (room_id, kind) where is_default;

create or replace function public.session_json(p_session public.sessions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_session.id,
    'room_id', p_session.room_id,
    'name', p_session.name,
    'is_default', p_session.is_default,
    'kind', p_session.kind,
    'created_at', p_session.created_at,
    'members', coalesce(
      (select jsonb_agg(sm.uid order by sm.added_at, sm.uid)
       from public.session_members sm where sm.session_id = p_session.id),
      '[]'::jsonb
    )
  );
$$;

-- The name a room's own session gets: the room's name, at most 40 characters.
create function public.room_session_name(p_room_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(public.clean_line(p_room_name, 40), ''), 'Untitled room');
$$;

-- Makes sure the room has both default sessions and that this person is in both.
-- Returns true when something changed (the caller then bumps sessions_rev).
create function public.ensure_default_sessions(p_room uuid, p_uid uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_chat uuid;
  v_prompt uuid;
  v_changed boolean := false;
  v_n integer;
begin
  select * into v_room from public.rooms r where r.id = p_room;
  if not found then
    return false;
  end if;
  select s.id into v_chat from public.sessions s
  where s.room_id = p_room and s.is_default and s.kind = 'chat';
  if v_chat is null then
    insert into public.sessions (room_id, name, is_default, kind, created_by, created_at)
    values (p_room, 'General', true, 'chat', v_room.host_uid, v_room.created_at)
    returning id into v_chat;
    v_changed := true;
  end if;
  select s.id into v_prompt from public.sessions s
  where s.room_id = p_room and s.is_default and s.kind = 'prompt';
  if v_prompt is null then
    insert into public.sessions (room_id, name, is_default, kind, created_by, created_at)
    values (
      p_room, public.room_session_name(v_room.name), true, 'prompt', v_room.host_uid,
      v_room.created_at + interval '1 millisecond'
    )
    returning id into v_prompt;
    v_changed := true;
  end if;
  if p_uid is not null then
    insert into public.session_members (session_id, uid)
    values (v_chat, p_uid), (v_prompt, p_uid)
    on conflict do nothing;
    get diagnostics v_n = row_count;
    v_changed := v_changed or v_n > 0;
  end if;
  return v_changed;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Older rooms: the first session becomes the room's session; a new General chat for everyone
-- ---------------------------------------------------------------------------------------------

update public.sessions s
set name = public.room_session_name(r.name)
from public.rooms r
where r.id = s.room_id and s.is_default and s.kind = 'prompt';

insert into public.sessions (room_id, name, is_default, kind, created_by, created_at)
select r.id, 'General', true, 'chat', r.host_uid, r.created_at
from public.rooms r
where not exists (
  select 1 from public.sessions s where s.room_id = r.id and s.is_default and s.kind = 'chat'
);

insert into public.session_members (session_id, uid)
select s.id, m.uid
from public.sessions s
join public.room_members m on m.room_id = s.room_id and m.removed_at is null
where s.is_default
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------
-- Session functions
-- ---------------------------------------------------------------------------------------------

create or replace function public.list_sessions(p_room uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rev integer;
begin
  if not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  select r.sessions_rev into v_rev from public.rooms r where r.id = p_room;
  return jsonb_build_object(
    'ok', true,
    'rev', v_rev,
    'sessions', coalesce(
      (select jsonb_agg(
         public.session_json(s)
         order by s.is_default desc, (s.kind = 'chat') desc, s.created_at, s.id
       )
       from public.sessions s
       where s.room_id = p_room and public.is_session_member(s.id)),
      '[]'::jsonb
    )
  );
end;
$$;

create or replace function public.create_session(p_room uuid, p_name text, p_members uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public.clean_line(p_name, 40);
  v_session public.sessions;
begin
  if not public.is_room_host(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  if public.close_if_idle(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if v_name = '' or not public.valid_session_members(p_room, p_members) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if (select count(*) from public.sessions s where s.room_id = p_room and not s.is_default) >= 24
  then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  insert into public.sessions (room_id, name, created_by)
  values (p_room, v_name, v_uid)
  returning * into v_session;
  insert into public.session_members (session_id, uid, added_at)
  select v_session.id, t.x, now() + t.n * interval '1 microsecond'
  from unnest(p_members) with ordinality as t (x, n);
  perform public.bump_sessions_rev(p_room);
  return jsonb_build_object('ok', true, 'session', public.session_json(v_session));
end;
$$;

-- Renames a session and/or replaces its member list (null = keep). General is never renamed;
-- the two default sessions always have everyone, so their members are never replaced.
create or replace function public.update_session(p_session uuid, p_name text, p_members uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
  v_name text;
begin
  select * into v_session from public.sessions s where s.id = p_session for update;
  if not found or not public.is_room_host(v_session.room_id) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  if public.close_if_idle(v_session.room_id) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if (p_name is not null and v_session.is_default and v_session.kind = 'chat')
    or (p_members is not null and v_session.is_default) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if p_name is not null then
    v_name := public.clean_line(p_name, 40);
    if v_name = '' then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
    end if;
    update public.sessions s set name = v_name where s.id = p_session;
  end if;
  if p_members is not null then
    if not public.valid_session_members(v_session.room_id, p_members) then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
    end if;
    delete from public.session_members sm
    where sm.session_id = p_session and not (sm.uid = any (p_members));
    insert into public.session_members (session_id, uid, added_at)
    select p_session, t.x, now() + t.n * interval '1 microsecond'
    from unnest(p_members) with ordinality as t (x, n)
    on conflict do nothing;
  end if;
  perform public.bump_sessions_rev(v_session.room_id);
  select * into v_session from public.sessions s where s.id = p_session;
  return jsonb_build_object('ok', true, 'session', public.session_json(v_session));
end;
$$;

-- Sessions are never deleted (owner, ADR-013). Kept so older pages get a clear answer.
create or replace function public.delete_session(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions;
begin
  select * into v_session from public.sessions s where s.id = p_session;
  if not found or not public.is_room_host(v_session.room_id) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  return jsonb_build_object('ok', false, 'reason', 'invalid');
end;
$$;

create or replace function public.save_session_snapshot(p_session uuid, p_state text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_state bytea;
  v_room uuid;
begin
  if not public.is_session_member(p_session) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  select s.room_id into v_room from public.sessions s where s.id = p_session;
  if public.close_if_idle(v_room) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  begin
    v_state := decode(p_state, 'base64');
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;
  if v_state is null or octet_length(v_state) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if octet_length(v_state) > 8388608 then
    return jsonb_build_object('ok', false, 'reason', 'too_large');
  end if;
  insert into public.session_snapshots (session_id, state, updated_at, updated_by)
  values (p_session, v_state, now(), v_uid)
  on conflict (session_id) do update
    set state = excluded.state, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  update public.rooms r set last_active_at = now()
  where r.id = v_room and r.last_active_at < now() - interval '5 minutes';
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Rooms: create, join, heartbeat, save
-- ---------------------------------------------------------------------------------------------

create or replace function public.create_room(p_code text, p_name text, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public.clean_line(p_name, 60);
  v_display text := public.clean_line(p_display_name, 24);
  v_room public.rooms;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_code is null or p_code !~ '^[1-9A-HJKMNP-TV-Z]{6}$' or v_display = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if v_name = '' then
    v_name := 'Untitled room';
  end if;
  select * into v_room from public.rooms r where r.code = p_code;
  if found then
    if v_room.host_uid = v_uid then
      return jsonb_build_object('ok', true, 'room', public.room_json(v_room), 'slot', 1, 'uid', v_uid);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'code_taken');
  end if;
  if not public.rl_hit(v_uid, 'create', 5) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  begin
    insert into public.rooms (code, name, host_uid)
    values (p_code, v_name, v_uid)
    returning * into v_room;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'code_taken');
  end;
  insert into public.room_members (room_id, uid, slot, display_name)
  values (v_room.id, v_uid, 1, v_display);
  perform public.ensure_default_sessions(v_room.id, v_uid);
  return jsonb_build_object('ok', true, 'room', public.room_json(v_room), 'slot', 1, 'uid', v_uid);
end;
$$;

-- Gives host back to the person who had it before an automatic pass, when they are back.
create function public.give_host_back(p_room uuid, p_uid uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rooms r
  set host_uid = p_uid, auto_host_from = null, sessions_rev = r.sessions_rev + 1
  where r.id = p_room and r.auto_host_from = p_uid and r.host_uid <> p_uid;
  return found;
end;
$$;

-- Joins a room by its code (ADR-006 rules, rooms of 16) - and now:
--   * a closed room (ended, or idle for room_idle_days()) refuses new people ('ended'); people
--     who were in it may still open it, read-only;
--   * everyone is put in both default sessions;
--   * the person who was host before an automatic pass gets host back.
create or replace function public.join_room(p_code text, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_display text := public.clean_line(p_display_name, 24);
  v_room public.rooms;
  v_seen public.rooms;
  v_member public.room_members;
  v_active integer;
  v_slot smallint;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_code is null or p_code !~ '^[1-9A-HJKMNP-TV-Z]{6}$' or v_display = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  select * into v_room from public.rooms r where r.code = p_code for update;
  if not found then
    if not public.rl_hit(v_uid, 'join', 30) then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  perform public.close_if_idle(v_room.id);
  select * into v_room from public.rooms r where r.id = v_room.id;

  select * into v_member from public.room_members m where m.room_id = v_room.id and m.uid = v_uid;
  if found and v_member.removed_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'removed', 'name', v_room.name);
  end if;

  select count(*) into v_active
  from public.room_members m
  where m.room_id = v_room.id
    and m.uid <> v_uid
    and m.removed_at is null
    and m.left_at is null
    and m.last_seen_at > now() - interval '90 seconds';

  if v_member.uid is null then
    if not public.rl_hit(v_uid, 'join', 30) then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
    if v_room.closed_at is not null then
      return jsonb_build_object('ok', false, 'reason', 'ended', 'name', v_room.name);
    end if;
    if v_room.locked then
      return jsonb_build_object('ok', false, 'reason', 'locked', 'name', v_room.name);
    end if;
  end if;
  if v_active >= 16 then
    return jsonb_build_object('ok', false, 'reason', 'full', 'name', v_room.name);
  end if;

  select s.slot into v_slot
  from generate_series(1, 16) as s (slot)
  where not exists (
    select 1
    from public.room_members m
    where m.room_id = v_room.id
      and m.uid <> v_uid
      and m.slot = s.slot
      and m.removed_at is null
      and m.left_at is null
      and m.last_seen_at > now() - interval '90 seconds'
  )
  order by (s.slot = v_member.slot) desc nulls last, s.slot
  limit 1;

  insert into public.room_members (room_id, uid, slot, display_name)
  values (v_room.id, v_uid, v_slot, v_display)
  on conflict (room_id, uid) do update
    set slot = excluded.slot,
        display_name = excluded.display_name,
        last_seen_at = now(),
        left_at = null;

  if public.ensure_default_sessions(v_room.id, v_uid) then
    perform public.bump_sessions_rev(v_room.id);
  end if;
  perform public.give_host_back(v_room.id, v_uid);

  -- the answer says when the room was last used BEFORE this visit (the "quiet for days" notice)
  v_seen := v_room;
  select * into v_room from public.rooms r where r.id = v_room.id;
  v_room.last_active_at := v_seen.last_active_at;

  if v_room.closed_at is null then
    update public.rooms r set last_active_at = now()
    where r.id = v_room.id and r.last_active_at < now() - interval '5 minutes';
  end if;

  return jsonb_build_object('ok', true, 'room', public.room_json(v_room), 'slot', v_slot, 'uid', v_uid);
end;
$$;

-- Heartbeat while a room is open (as before), plus the host rules:
--   * the person who was host before an automatic pass gets it back;
--   * when the host has not been seen for 60 seconds, the earliest-joined person who is still
--     here (seen in the last 60 seconds, not the host) becomes host - at their own heartbeat, so
--     exactly one person can take it.
create or replace function public.touch_room(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.room_members;
  v_room public.rooms;
  v_next uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  select * into v_member from public.room_members m where m.room_id = p_room and m.uid = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if v_member.removed_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'removed');
  end if;
  update public.room_members m set last_seen_at = now(), left_at = null
  where m.room_id = p_room and m.uid = v_uid;
  perform public.close_if_idle(p_room);

  select * into v_room from public.rooms r where r.id = p_room for update;
  if v_room.closed_at is null then
    perform public.give_host_back(p_room, v_uid);
    select * into v_room from public.rooms r where r.id = p_room;
    if v_room.host_uid <> v_uid and not exists (
      select 1 from public.room_members h
      where h.room_id = p_room
        and h.uid = v_room.host_uid
        and h.removed_at is null
        and h.last_seen_at > now() - interval '60 seconds'
    ) then
      select m.uid into v_next
      from public.room_members m
      where m.room_id = p_room
        and m.uid <> v_room.host_uid
        and m.removed_at is null
        and m.left_at is null
        and m.last_seen_at > now() - interval '60 seconds'
      order by m.joined_at, m.uid
      limit 1;
      if v_next = v_uid then
        update public.rooms r
        set host_uid = v_uid,
            auto_host_from = coalesce(r.auto_host_from, r.host_uid),
            sessions_rev = r.sessions_rev + 1
        where r.id = p_room;
      end if;
    end if;
    update public.rooms r set last_active_at = now()
    where r.id = p_room and r.last_active_at < now() - interval '5 minutes';
  end if;
  select * into v_room from public.rooms r where r.id = p_room;
  return jsonb_build_object('ok', true, 'room', public.room_json(v_room));
end;
$$;

create or replace function public.save_snapshot(p_room uuid, p_state text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_state bytea;
begin
  if not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if public.close_if_idle(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  begin
    v_state := decode(p_state, 'base64');
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;
  if v_state is null or octet_length(v_state) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if octet_length(v_state) > 8388608 then
    return jsonb_build_object('ok', false, 'reason', 'too_large');
  end if;
  insert into public.room_snapshots (room_id, state, updated_at, updated_by)
  values (p_room, v_state, now(), v_uid)
  on conflict (room_id) do update
    set state = excluded.state, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  update public.rooms r set last_active_at = now()
  where r.id = p_room and r.last_active_at < now() - interval '5 minutes';
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Host powers
-- ---------------------------------------------------------------------------------------------

create or replace function public.set_room_locked(p_room uuid, p_locked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (select 1 from public.rooms r where r.id = p_room and r.host_uid = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  if public.close_if_idle(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  update public.rooms r set locked = coalesce(p_locked, false), last_active_at = now()
  where r.id = p_room;
  return jsonb_build_object('ok', true, 'locked', coalesce(p_locked, false));
end;
$$;

-- A hand-over by the host is final: the person who was host before an automatic pass no longer
-- gets it back.
create or replace function public.transfer_host(p_room uuid, p_uid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (select 1 from public.rooms r where r.id = p_room and r.host_uid = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  if p_uid = v_uid or not exists (
    select 1 from public.room_members m
    where m.room_id = p_room and m.uid = p_uid and m.removed_at is null and m.left_at is null
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  update public.rooms r
  set host_uid = p_uid, auto_host_from = null, sessions_rev = r.sessions_rev + 1
  where r.id = p_room;
  return jsonb_build_object('ok', true, 'host_uid', p_uid);
end;
$$;

-- Ends the room for everyone: read-only from now on, deleted 30 days later.
create function public.end_room(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
begin
  select * into v_room from public.rooms r where r.id = p_room and r.host_uid = v_uid for update;
  if not found or not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_host');
  end if;
  if v_room.closed_at is null then
    update public.rooms r
    set closed_at = now(), closed_reason = 'ended', sessions_rev = r.sessions_rev + 1
    where r.id = p_room
    returning * into v_room;
  end if;
  return jsonb_build_object('ok', true, 'room', public.room_json(v_room));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Realtime: people in a closed room still receive (they may be reading), nobody sends
-- ---------------------------------------------------------------------------------------------

create function public.can_send_room_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_use_room_topic(p_topic)
    and case
      when p_topic like 'room:%' then public.is_room_open(substring(p_topic from 6)::uuid)
      when p_topic like 'session:%' then exists (
        select 1 from public.sessions s
        where s.id = substring(p_topic from 9)::uuid and public.is_room_open(s.room_id)
      )
      else false
    end;
$$;

drop policy "room members send on their room channel" on realtime.messages;
create policy "room members send on their room channel"
on realtime.messages for insert to authenticated
with check (
  realtime.messages.extension = 'broadcast'
  and public.can_send_room_topic((select realtime.topic()))
);

-- ---------------------------------------------------------------------------------------------
-- Clean-up: close idle rooms, delete rooms closed 30 days ago (pg_cron runs this daily)
-- ---------------------------------------------------------------------------------------------

create or replace function public.delete_idle_rooms()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  update public.rooms r
  set closed_at = r.last_active_at + make_interval(days => public.room_idle_days()),
      closed_reason = 'idle',
      sessions_rev = r.sessions_rev + 1
  where r.closed_at is null
    and r.last_active_at < now() - make_interval(days => public.room_idle_days());
  delete from public.rooms r where r.closed_at < now() - interval '30 days';
  get diagnostics v_deleted = row_count;
  delete from public.room_events_rl e where e.at < now() - interval '1 day';
  delete from auth.users u
  where u.is_anonymous is true
    and u.created_at < now() - interval '30 days'
    and not exists (select 1 from public.room_members m where m.uid = u.id)
    and not exists (select 1 from public.rooms r where r.host_uid = u.id);
  return v_deleted;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------------

revoke execute on function public.end_room(uuid) from public, anon;
grant execute on function public.end_room(uuid) to authenticated;
revoke execute on function public.can_send_room_topic(text) from public, anon;
grant execute on function public.can_send_room_topic(text) to authenticated;

revoke execute on function public.room_idle_days() from public, anon, authenticated;
revoke execute on function public.close_if_idle(uuid) from public, anon, authenticated;
revoke execute on function public.is_room_open(uuid) from public, anon, authenticated;
revoke execute on function public.room_session_name(text) from public, anon, authenticated;
revoke execute on function public.ensure_default_sessions(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.give_host_back(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.room_json(public.rooms) from public, anon, authenticated;
revoke execute on function public.session_json(public.sessions) from public, anon, authenticated;
revoke execute on function public.delete_idle_rooms() from public, anon, authenticated;
