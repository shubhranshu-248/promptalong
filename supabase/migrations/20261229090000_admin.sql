-- The admin panel (ADR-015) and what it controls.
--
--   * admins: who may use it. Nobody can add themselves: a row is added by hand in the SQL editor
--     (docs/runbooks/admin.md). An admin signs in with e-mail and password; the anonymous ids of
--     the site's visitors are never admins.
--   * Admins never see room content: no prompts, answers, chat, notes, files or room codes, also
--     not for reported rooms. They see names, counts, sizes and times.
--   * app_settings: switches (create, join, voice, maintenance), limits, the announcement and the
--     editable home page texts. public_config() gives the site what it needs.
--   * device_bans, reports, client_errors, usage_daily, admin_log (every admin action is kept).
--   * The API functions keep their names and arguments, so pages already open keep working.

-- ---------------------------------------------------------------------------------------------
-- Tables (nobody reads or writes them directly)
-- ---------------------------------------------------------------------------------------------

create table public.admins (
  uid uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.device_bans (
  uid uuid primary key,
  reason text not null default '' check (char_length(reason) <= 200),
  until timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms (id) on delete set null,
  room_name text not null default '',
  reporter_uid uuid,
  reported_uid uuid,
  reported_name text not null default '',
  category text not null
    check (category in ('abuse', 'sexual', 'illegal', 'spam', 'privacy', 'other')),
  message text not null default '' check (char_length(message) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index reports_status_idx on public.reports (status, created_at desc);
create index reports_room_idx on public.reports (room_id);

create table public.client_errors (
  id text primary key check (char_length(id) between 8 and 64),
  message text not null check (char_length(message) between 1 and 300),
  place text not null default '' check (char_length(place) <= 120),
  browser text not null default '' check (char_length(browser) <= 80),
  count integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'resolved'))
);

create table public.usage_daily (
  day date not null default current_date,
  provider text not null check (char_length(provider) between 1 and 32),
  model text not null check (char_length(model) between 1 and 80),
  answers integer not null default 0,
  failed integer not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  first_ms_sum bigint not null default 0,
  first_ms_n integer not null default 0,
  total_ms_sum bigint not null default 0,
  primary key (day, provider, model)
);

create table public.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_uid uuid,
  action text not null,
  target text not null default '',
  details jsonb not null default '{}'::jsonb
);
create index admin_log_at_idx on public.admin_log (at desc);

alter table public.site_counters add column rooms integer not null default 0;
alter table public.site_counters add column joins integer not null default 0;
alter table public.site_counters add column new_people integer not null default 0;
alter table public.site_counters add column peak_people integer not null default 0;
alter table public.site_counters add column calls integer not null default 0;

do $$
declare
  t text;
begin
  foreach t in array array[
    'admins', 'app_settings', 'device_bans', 'reports', 'client_errors', 'usage_daily', 'admin_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end;
$$;

-- the numbers of days before these counters existed, as far as the rooms are still there
insert into public.site_counters (day, rooms)
select r.created_at::date, count(*) from public.rooms r group by 1
on conflict (day) do update set rooms = excluded.rooms;

alter table public.room_events_rl drop constraint room_events_rl_kind_check;
alter table public.room_events_rl add constraint room_events_rl_kind_check
  check (kind in ('create', 'join', 'contact', 'send', 'terms', 'report', 'error', 'call'));

-- ---------------------------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------------------------

create function public.default_settings()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'maintenance', false,
    'maintenance_message', '',
    'allow_create', true,
    'allow_join', true,
    'allow_voice', true,
    'banner', jsonb_build_object('on', false, 'text', '', 'tone', 'info'),
    'room_idle_days', 5,
    'keep_closed_days', 30,
    'rooms_per_hour', 5,
    'joins_per_hour', 30,
    'sessions_per_room', 24,
    'prompt_ideas', '[]'::jsonb,
    'credit_line', '',
    'about', ''
  );
$$;

create function public.setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.value from public.app_settings s where s.key = p_key),
    public.default_settings() -> p_key
  );
$$;

create function public.setting_int(p_key text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (public.setting(p_key) #>> '{}')::integer;
$$;

create function public.setting_on(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.setting(p_key) = 'true'::jsonb;
$$;

-- A value an admin may save for a key (anything else is refused).
create function public.valid_setting(p_key text, p_value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_type text := jsonb_typeof(p_value);
  v_low integer;
  v_high integer;
begin
  if p_key in ('maintenance', 'allow_create', 'allow_join', 'allow_voice') then
    return v_type = 'boolean';
  end if;
  if p_key in ('maintenance_message', 'credit_line') then
    return v_type = 'string' and char_length(p_value #>> '{}') <= 300;
  end if;
  if p_key = 'about' then
    return v_type = 'string' and char_length(p_value #>> '{}') <= 20000;
  end if;
  if p_key = 'banner' then
    return v_type = 'object'
      and jsonb_typeof(p_value -> 'on') = 'boolean'
      and jsonb_typeof(p_value -> 'text') = 'string'
      and char_length(p_value ->> 'text') <= 300
      and coalesce(p_value ->> 'tone', '') in ('info', 'warn');
  end if;
  if p_key = 'prompt_ideas' then
    return v_type = 'array'
      and jsonb_array_length(p_value) <= 6
      and not exists (
        select 1 from jsonb_array_elements(p_value) as i (v)
        where jsonb_typeof(i.v) <> 'string' or char_length(i.v #>> '{}') not between 3 and 160
      );
  end if;
  select l.low, l.high into v_low, v_high
  from (values
    ('room_idle_days', 1, 90),
    ('keep_closed_days', 1, 90),
    ('rooms_per_hour', 1, 100),
    ('joins_per_hour', 5, 500),
    ('sessions_per_room', 1, 60)
  ) as l (key, low, high)
  where l.key = p_key;
  return v_low is not null
    and v_type = 'number'
    and (p_value #>> '{}') ~ '^[0-9]{1,4}$'
    and (p_value #>> '{}')::integer between v_low and v_high;
end;
$$;

-- What the site shows and obeys (anyone may read it).
create function public.public_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'maintenance', public.setting_on('maintenance'),
    'maintenance_message', public.setting('maintenance_message'),
    'allow_create', public.setting_on('allow_create'),
    'allow_join', public.setting_on('allow_join'),
    'allow_voice', public.setting_on('allow_voice'),
    'banner', public.setting('banner'),
    'room_idle_days', public.setting_int('room_idle_days'),
    'keep_closed_days', public.setting_int('keep_closed_days'),
    'prompt_ideas', public.setting('prompt_ideas'),
    'credit_line', public.setting('credit_line'),
    'about', public.setting('about')
  );
$$;

create or replace function public.room_idle_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select public.setting_int('room_idle_days');
$$;

-- The hourly limits for creating and joining come from the settings.
create or replace function public.rl_hit(p_uid uuid, p_kind text, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_max integer := case p_kind
    when 'create' then public.setting_int('rooms_per_hour')
    when 'join' then public.setting_int('joins_per_hour')
    else p_max
  end;
begin
  select count(*) into v_count
  from public.room_events_rl e
  where e.uid = p_uid and e.kind = p_kind and e.at > now() - interval '1 hour';
  if v_count >= v_max then
    return false;
  end if;
  insert into public.room_events_rl (uid, kind) values (p_uid, p_kind);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Bans: a banned browser cannot create or join rooms, and loses the ones it has open
-- ---------------------------------------------------------------------------------------------

create function public.is_banned(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.device_bans b
    where b.uid = p_uid and (b.until is null or b.until > now())
  );
$$;

create or replace function public.is_room_member(p_room uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.room_members m
    where m.room_id = p_room
      and m.uid = (select auth.uid())
      and m.removed_at is null
      and m.left_at is null
  ) and not public.is_banned((select auth.uid()));
$$;

-- ---------------------------------------------------------------------------------------------
-- Rooms: the same functions behind a gate that knows the switches, the bans and the counters
-- ---------------------------------------------------------------------------------------------

alter function public.create_room(text, text, text) rename to create_room_inner;
alter function public.join_room(text, text) rename to join_room_inner;
alter function public.touch_room(uuid) rename to touch_room_inner;
alter function public.create_session(uuid, text, uuid[]) rename to create_session_inner;
revoke execute on function public.create_room_inner(text, text, text) from public, anon, authenticated;
revoke execute on function public.join_room_inner(text, text) from public, anon, authenticated;
revoke execute on function public.touch_room_inner(uuid) from public, anon, authenticated;
revoke execute on function public.create_session_inner(uuid, text, uuid[]) from public, anon, authenticated;

create function public.count_people_now()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.room_members m
  join public.rooms r on r.id = m.room_id and r.closed_at is null
  where m.removed_at is null
    and m.left_at is null
    and m.last_seen_at > now() - interval '90 seconds';
$$;

create function public.create_room(p_code text, p_name text, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_known boolean;
  v_new boolean;
  v_res jsonb;
begin
  if v_uid is not null then
    if public.is_banned(v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'banned');
    end if;
    if public.setting_on('maintenance') then
      return jsonb_build_object('ok', false, 'reason', 'maintenance');
    end if;
    if not public.setting_on('allow_create') then
      return jsonb_build_object('ok', false, 'reason', 'create_off');
    end if;
  end if;
  v_known := exists (select 1 from public.rooms r where r.code = p_code);
  v_new := not exists (select 1 from public.room_members m where m.uid = v_uid);
  v_res := public.create_room_inner(p_code, p_name, p_display_name);
  if (v_res ->> 'ok')::boolean and not v_known then
    insert into public.site_counters as c (day, rooms, new_people, peak_people)
    values (current_date, 1, v_new::integer, public.count_people_now())
    on conflict (day) do update
      set rooms = c.rooms + 1,
          new_people = c.new_people + excluded.new_people,
          peak_people = greatest(c.peak_people, excluded.peak_people);
  end if;
  return v_res;
end;
$$;

create function public.join_room(p_code text, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_new boolean;
  v_seat boolean;
  v_res jsonb;
begin
  if v_uid is not null then
    if public.is_banned(v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'banned');
    end if;
    if public.setting_on('maintenance') then
      return jsonb_build_object('ok', false, 'reason', 'maintenance');
    end if;
  end if;
  v_seat := exists (
    select 1 from public.room_members m
    join public.rooms r on r.id = m.room_id
    where r.code = p_code and m.uid = v_uid
  );
  if v_uid is not null and not v_seat and not public.setting_on('allow_join') then
    return jsonb_build_object('ok', false, 'reason', 'join_off');
  end if;
  v_new := not exists (select 1 from public.room_members m where m.uid = v_uid);
  v_res := public.join_room_inner(p_code, p_display_name);
  if (v_res ->> 'ok')::boolean and not v_seat then
    insert into public.site_counters as c (day, joins, new_people, peak_people)
    values (current_date, 1, v_new::integer, public.count_people_now())
    on conflict (day) do update
      set joins = c.joins + 1,
          new_people = c.new_people + excluded.new_people,
          peak_people = greatest(c.peak_people, excluded.peak_people);
  end if;
  return v_res;
end;
$$;

create function public.touch_room(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_banned(auth.uid()) then
    return jsonb_build_object('ok', false, 'reason', 'removed');
  end if;
  return public.touch_room_inner(p_room);
end;
$$;

create function public.create_session(p_room uuid, p_name text, p_members uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.is_room_host(p_room) and (
    select count(*) from public.sessions s where s.room_id = p_room and not s.is_default
  ) >= public.setting_int('sessions_per_room') then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  return public.create_session_inner(p_room, p_name, p_members);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What pages report: answers (numbers only), errors, calls, abuse
-- ---------------------------------------------------------------------------------------------

-- One finished answer: provider, model, how long it took and how many tokens. No content.
create function public.note_answer(
  p_room uuid, p_provider text, p_model text, p_ok boolean,
  p_input integer, p_output integer, p_first_ms integer, p_total_ms integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_provider text := public.clean_line(p_provider, 32);
  v_model text := public.clean_line(p_model, 80);
  v_first integer := least(greatest(coalesce(p_first_ms, -1), -1), 600000);
begin
  if not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if not public.rl_hit(v_uid, 'send', 600) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if v_provider !~ '^[a-z0-9-]+$' then
    v_provider := 'other';
  end if;
  -- the name of a model on somebody's own server is theirs; and one day keeps at most 300 names
  if v_provider = 'custom' or v_model = '' or (
    not exists (
      select 1 from public.usage_daily u
      where u.day = current_date and u.provider = v_provider and u.model = v_model
    )
    and (select count(*) from public.usage_daily u where u.day = current_date) >= 300
  ) then
    v_model := 'other';
  end if;
  insert into public.usage_daily as u (
    day, provider, model, answers, failed, input_tokens, output_tokens,
    first_ms_sum, first_ms_n, total_ms_sum
  ) values (
    current_date, v_provider, v_model,
    1, (not coalesce(p_ok, false))::integer,
    least(greatest(coalesce(p_input, 0), 0), 5000000),
    least(greatest(coalesce(p_output, 0), 0), 1000000),
    greatest(v_first, 0), (v_first >= 0)::integer,
    least(greatest(coalesce(p_total_ms, 0), 0), 3600000)
  )
  on conflict (day, provider, model) do update
    set answers = u.answers + 1,
        failed = u.failed + excluded.failed,
        input_tokens = u.input_tokens + excluded.input_tokens,
        output_tokens = u.output_tokens + excluded.output_tokens,
        first_ms_sum = u.first_ms_sum + excluded.first_ms_sum,
        first_ms_n = u.first_ms_n + excluded.first_ms_n,
        total_ms_sum = u.total_ms_sum + excluded.total_ms_sum;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.note_call(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if not public.setting_on('allow_voice') then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if not public.rl_hit(auth.uid(), 'call', 60) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.site_counters as c (day, calls) values (current_date, 1)
  on conflict (day) do update set calls = c.calls + 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- An error in the app, already stripped of content by the page. The same error is one row.
create function public.report_error(p_id text, p_message text, p_place text, p_browser text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_message text := public.clean_line(p_message, 300);
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_id is null or p_id !~ '^[0-9a-f]{8,64}$' or v_message = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if not public.rl_hit(v_uid, 'error', 20) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if not exists (select 1 from public.client_errors e where e.id = p_id)
    and (select count(*) from public.client_errors) >= 1000 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  insert into public.client_errors as e (id, message, place, browser)
  values (p_id, v_message, public.clean_line(p_place, 120), public.clean_line(p_browser, 80))
  on conflict (id) do update
    set count = e.count + 1, last_at = now(), browser = excluded.browser, status = 'open';
  return jsonb_build_object('ok', true);
end;
$$;

-- Reports a room or a person in it. The report holds what the reporter writes and the names; the
-- room's content is not copied and stays unreadable for admins.
create function public.report_room(
  p_room uuid, p_category text, p_message text, p_person uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_name text := '';
begin
  select r.* into v_room from public.rooms r
  join public.room_members m on m.room_id = r.id and m.uid = v_uid
  where r.id = p_room;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if p_category is null
    or p_category not in ('abuse', 'sexual', 'illegal', 'spam', 'privacy', 'other')
    or char_length(coalesce(p_message, '')) > 1000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if p_person is not null then
    select m.display_name into v_name from public.room_members m
    where m.room_id = p_room and m.uid = p_person;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'invalid');
    end if;
  end if;
  if not public.rl_hit(v_uid, 'report', 5) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.reports (
    room_id, room_name, reporter_uid, reported_uid, reported_name, category, message
  ) values (
    p_room, v_room.name, v_uid, p_person, v_name, p_category, btrim(coalesce(p_message, ''))
  );
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Admin functions: each one checks is_admin() first
-- ---------------------------------------------------------------------------------------------

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admins a
    join auth.users u on u.id = a.uid
    where a.uid = (select auth.uid()) and u.is_anonymous is not true
      -- with two-step sign-in set up, the password alone is not enough
      and (
        (select auth.jwt() ->> 'aal') = 'aal2'
        or not exists (
          select 1 from auth.mfa_factors f where f.user_id = u.id and f.status::text = 'verified'
        )
      )
  );
$$;

create function public.admin_note(p_action text, p_target text, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.admin_log (admin_uid, action, target, details)
  values (auth.uid(), p_action, coalesce(p_target, ''), coalesce(p_details, '{}'::jsonb));
$$;

create function public.admin_me()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.is_admin()
    then jsonb_build_object('ok', true)
    else jsonb_build_object('ok', false, 'reason', 'not_admin')
  end;
$$;

create function public.admin_overview(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 7), 365);
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object(
    'ok', true,
    'now', public.public_stats() || jsonb_build_object(
      'rooms_total', (select count(*) from public.rooms),
      'rooms_open', (select count(*) from public.rooms r where r.closed_at is null),
      'rooms_locked', (select count(*) from public.rooms r where r.closed_at is null and r.locked),
      'sessions', (select count(*) from public.sessions),
      'devices', (select count(*) from auth.users u where u.is_anonymous is true),
      'devices_month', (
        select count(distinct m.uid) from public.room_members m
        where m.last_seen_at > now() - interval '30 days'
      ),
      'reports_open', (select count(*) from public.reports r where r.status = 'open'),
      'messages_open', (select count(*) from public.contact_messages c where c.status = 'open'),
      'errors_open', (select count(*) from public.client_errors e where e.status = 'open'),
      'bans', (
        select count(*) from public.device_bans b where b.until is null or b.until > now()
      )
    ),
    'storage', jsonb_build_object(
      'database_bytes', pg_database_size(current_database()),
      'rooms_bytes', (select coalesce(sum(octet_length(s.state)), 0) from public.room_snapshots s),
      'sessions_bytes',
        (select coalesce(sum(octet_length(s.state)), 0) from public.session_snapshots s)
    ),
    'cleanup', exists (select 1 from pg_catalog.pg_extension e where e.extname = 'pg_cron'),
    'days', (
      select jsonb_agg(
        jsonb_build_object(
          'day', d.day::date,
          'sends', coalesce(c.sends, 0),
          'rooms', coalesce(c.rooms, 0),
          'joins', coalesce(c.joins, 0),
          'new_people', coalesce(c.new_people, 0),
          'peak_people', coalesce(c.peak_people, 0),
          'calls', coalesce(c.calls, 0)
        ) order by d.day
      )
      from generate_series(current_date - (v_days - 1), current_date, interval '1 day') as d (day)
      left join public.site_counters c on c.day = d.day::date
    )
  );
end;
$$;

create function public.admin_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from date := current_date - (least(greatest(coalesce(p_days, 30), 1), 365) - 1);
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object(
    'ok', true,
    'models', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.answers desc)
      from (
        select u.provider, u.model,
          sum(u.answers) as answers, sum(u.failed) as failed,
          sum(u.input_tokens) as input_tokens, sum(u.output_tokens) as output_tokens,
          round(sum(u.first_ms_sum)::numeric / nullif(sum(u.first_ms_n), 0)) as first_ms,
          round(sum(u.total_ms_sum)::numeric / nullif(sum(u.answers), 0)) as total_ms
        from public.usage_daily u where u.day >= v_from
        group by u.provider, u.model
        order by sum(u.answers) desc limit 100
      ) x
    ), '[]'::jsonb),
    'days', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.day)
      from (
        select u.day, sum(u.answers) as answers, sum(u.failed) as failed,
          sum(u.input_tokens) as input_tokens, sum(u.output_tokens) as output_tokens,
          round(sum(u.first_ms_sum)::numeric / nullif(sum(u.first_ms_n), 0)) as first_ms
        from public.usage_daily u where u.day >= v_from group by u.day
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- Rooms: names, people, times and sizes. No codes (a code opens the room) and no content.
create function public.admin_rooms(
  p_search text default '', p_state text default 'all', p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := lower(public.clean_line(p_search, 60));
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return (
    with hits as (
      select r.*, (
        select count(*) from public.room_members m
        where m.room_id = r.id and m.removed_at is null and m.left_at is null
          and m.last_seen_at > now() - interval '90 seconds'
      ) as here
      from public.rooms r
      where (v_search = '' or strpos(lower(r.name), v_search) > 0 or r.id::text = v_search)
        and case coalesce(p_state, 'all')
          when 'open' then r.closed_at is null
          when 'closed' then r.closed_at is not null
          when 'reported' then exists (
            select 1 from public.reports x where x.room_id = r.id and x.status = 'open'
          )
          else true
        end
    ), page as (
      select * from hits where coalesce(p_state, '') <> 'live' or here > 0
    )
    select jsonb_build_object(
      'ok', true,
      'total', (select count(*) from page),
      'rooms', coalesce((
        select jsonb_agg(to_jsonb(x)) from (
          select p.id, p.name, p.locked, p.created_at, p.last_active_at, p.closed_at,
            p.closed_reason, p.here,
            (select count(*) from public.room_members m
             where m.room_id = p.id and m.removed_at is null) as people,
            (select count(*) from public.sessions s where s.room_id = p.id) as sessions,
            coalesce((select octet_length(s.state) from public.room_snapshots s
                      where s.room_id = p.id), 0)
              + coalesce((select sum(octet_length(ss.state)) from public.session_snapshots ss
                          join public.sessions s on s.id = ss.session_id
                          where s.room_id = p.id), 0) as bytes,
            (select count(*) from public.reports x
             where x.room_id = p.id and x.status = 'open') as reports
          from page p
          order by p.here desc, p.last_active_at desc
          limit 50 offset greatest(coalesce(p_offset, 0), 0)
        ) x
      ), '[]'::jsonb)
    )
  );
end;
$$;

create function public.admin_room(p_room uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object(
    'ok', true,
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'uid', m.uid, 'name', m.display_name, 'joined_at', m.joined_at,
        'last_seen_at', m.last_seen_at, 'host', r.host_uid = m.uid,
        'removed', m.removed_at is not null, 'banned', public.is_banned(m.uid),
        'here', m.removed_at is null and m.left_at is null
          and m.last_seen_at > now() - interval '90 seconds'
      ) order by m.joined_at)
      from public.room_members m join public.rooms r on r.id = m.room_id
      where m.room_id = p_room
    ), '[]'::jsonb),
    'sessions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', s.name, 'kind', s.kind, 'created_at', s.created_at,
        'people', (select count(*) from public.session_members sm where sm.session_id = s.id)
      ) order by s.created_at)
      from public.sessions s where s.room_id = p_room
    ), '[]'::jsonb)
  );
end;
$$;

create function public.admin_close_room(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  update public.rooms r
  set closed_at = now(), closed_reason = 'ended', sessions_rev = r.sessions_rev + 1
  where r.id = p_room and r.closed_at is null
  returning r.name into v_name;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform public.admin_note('close_room', p_room::text, jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_delete_room(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  delete from public.rooms r where r.id = p_room returning r.name into v_name;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform public.admin_note('delete_room', p_room::text, jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_people(p_search text default '', p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_search text := lower(public.clean_line(p_search, 60));
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return (
    with people as (
      select m.uid,
        (array_agg(m.display_name order by m.last_seen_at desc))[1] as name,
        count(*) as rooms,
        count(*) filter (where r.host_uid = m.uid) as hosting,
        count(*) filter (where m.removed_at is not null) as removed_from,
        min(m.joined_at) as first_at,
        max(m.last_seen_at) as last_at
      from public.room_members m join public.rooms r on r.id = m.room_id
      group by m.uid
    ), hits as (
      select p.*, public.is_banned(p.uid) as banned from people p
      where v_search = '' or strpos(lower(p.name), v_search) > 0 or p.uid::text = v_search
    )
    select jsonb_build_object(
      'ok', true,
      'total', (select count(*) from hits),
      'people', coalesce((
        select jsonb_agg(to_jsonb(x)) from (
          select * from hits order by last_at desc
          limit 50 offset greatest(coalesce(p_offset, 0), 0)
        ) x
      ), '[]'::jsonb),
      'bans', coalesce((
        select jsonb_agg(jsonb_build_object(
          'uid', b.uid, 'reason', b.reason, 'until', b.until, 'created_at', b.created_at,
          'name', (select m.display_name from public.room_members m where m.uid = b.uid
                   order by m.last_seen_at desc limit 1)
        ) order by b.created_at desc)
        from public.device_bans b
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- p_days null = until it is lifted.
create function public.admin_ban(p_uid uuid, p_reason text, p_days integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  if p_uid is null or exists (select 1 from public.admins a where a.uid = p_uid)
    or (p_days is not null and p_days not between 1 and 3650) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  insert into public.device_bans (uid, reason, until, created_by)
  values (p_uid, public.clean_line(p_reason, 200), now() + make_interval(days => p_days), auth.uid())
  on conflict (uid) do update
    set reason = excluded.reason, until = excluded.until, created_at = now(),
        created_by = excluded.created_by;
  perform public.admin_note('ban', p_uid::text, jsonb_build_object('days', p_days, 'reason', p_reason));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_unban(p_uid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  delete from public.device_bans b where b.uid = p_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform public.admin_note('unban', p_uid::text);
  return jsonb_build_object('ok', true);
end;
$$;

-- A data-deletion request: the person's own rooms (with everything in them), seats, consent
-- records and messages go now, and their anonymous id with them.
create function public.admin_delete_person(p_uid uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rooms integer;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  if not exists (select 1 from auth.users u where u.id = p_uid and u.is_anonymous is true)
    or exists (select 1 from public.admins a where a.uid = p_uid) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  delete from public.rooms r where r.host_uid = p_uid;
  get diagnostics v_rooms = row_count;
  delete from public.room_members m where m.uid = p_uid;
  delete from public.session_members m where m.uid = p_uid;
  delete from public.terms_acceptance t where t.uid = p_uid;
  delete from public.contact_messages c where c.uid = p_uid;
  delete from public.room_events_rl e where e.uid = p_uid;
  delete from auth.users u where u.id = p_uid;
  perform public.admin_note('delete_person', p_uid::text, jsonb_build_object('rooms', v_rooms));
  return jsonb_build_object('ok', true, 'rooms', v_rooms);
end;
$$;

create function public.admin_reports(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object('ok', true, 'reports', coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select r.id, r.room_id, r.room_name, r.reported_uid, r.reported_name, r.reporter_uid,
        r.category, r.message, r.status, r.note, r.created_at, r.handled_at,
        r.room_id is not null as room_exists,
        (select q.closed_at is not null from public.rooms q where q.id = r.room_id) as room_closed,
        public.is_banned(r.reported_uid) as banned
      from public.reports r
      where p_status = 'all' or (r.status = 'open') = (p_status = 'open')
      order by r.created_at desc limit 200
    ) x
  ), '[]'::jsonb));
end;
$$;

create function public.admin_handle_report(p_id uuid, p_status text, p_note text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  update public.reports r
  set status = p_status, note = left(coalesce(p_note, ''), 500),
      handled_at = case when p_status = 'open' then null else now() end
  where r.id = p_id and p_status in ('open', 'resolved', 'dismissed');
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform public.admin_note('report_' || p_status, p_id::text);
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_messages(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object('ok', true, 'messages', coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select c.id, c.uid, c.kind, c.name, c.email, c.message, c.status, c.created_at
      from public.contact_messages c
      where p_status = 'all' or (c.status = 'open') = (p_status = 'open')
      order by c.created_at desc limit 200
    ) x
  ), '[]'::jsonb));
end;
$$;

create function public.admin_handle_message(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  update public.contact_messages c set status = p_status
  where c.id = p_id and p_status in ('open', 'resolved');
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  perform public.admin_note('message_' || p_status, p_id::text);
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_errors(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object('ok', true, 'errors', coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select * from public.client_errors e
      where p_status = 'all' or (e.status = 'open') = (p_status = 'open')
      order by e.last_at desc limit 200
    ) x
  ), '[]'::jsonb));
end;
$$;

create function public.admin_handle_error(p_id text, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  update public.client_errors e set status = p_status
  where e.id = p_id and p_status in ('open', 'resolved');
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object(
    'ok', true,
    'defaults', public.default_settings(),
    'settings', public.default_settings() || coalesce(
      (select jsonb_object_agg(s.key, s.value) from public.app_settings s), '{}'::jsonb
    )
  );
end;
$$;

create function public.admin_save_setting(p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  if p_key is null or p_value is null or not coalesce(public.valid_setting(p_key, p_value), false) then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  insert into public.app_settings (key, value, updated_by) values (p_key, p_value, auth.uid())
  on conflict (key) do update
    set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  perform public.admin_note('setting', p_key, jsonb_build_object('value', p_value));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_legal()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object(
    'ok', true,
    'pages', public.list_legal_pages(),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', v.slug, 'version', v.version, 'title', v.title, 'body', v.body,
        'saved_at', v.saved_at
      ) order by v.slug, v.version desc)
      from public.legal_page_versions v
    ), '[]'::jsonb)
  );
end;
$$;

-- p_version is the version that was edited: a save on top of someone else's newer one is refused.
create function public.admin_save_legal(p_slug text, p_title text, p_body text, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_title text := public.clean_line(p_title, 80);
  v_page public.legal_pages;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  if v_title = '' or char_length(btrim(coalesce(p_body, ''))) not between 1 and 100000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  update public.legal_pages p
  set title = v_title, body = p_body, version = p.version + 1, updated_at = now(),
      updated_by = auth.uid()
  where p.slug = p_slug and p.version = p_version
  returning * into v_page;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'changed');
  end if;
  insert into public.legal_page_versions (slug, version, title, body, saved_by)
  values (v_page.slug, v_page.version, v_page.title, v_page.body, auth.uid());
  perform public.admin_note('legal', p_slug, jsonb_build_object('version', v_page.version));
  return jsonb_build_object('ok', true, 'version', v_page.version);
end;
$$;

create function public.admin_history(p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  return jsonb_build_object('ok', true, 'entries', coalesce((
    select jsonb_agg(to_jsonb(x)) from (
      select l.id, l.at, l.action, l.target, l.details from public.admin_log l
      order by l.at desc, l.id desc limit 100 offset greatest(coalesce(p_offset, 0), 0)
    ) x
  ), '[]'::jsonb));
end;
$$;

-- Runs the daily clean-up now (it also runs by itself where pg_cron is on).
create function public.admin_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  v_deleted := public.delete_idle_rooms();
  perform public.admin_note('cleanup', '', jsonb_build_object('rooms', v_deleted));
  return jsonb_build_object('ok', true, 'rooms', v_deleted);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Clean-up: the settings' days, and the new tables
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
  delete from public.rooms r
  where r.closed_at < now() - make_interval(days => public.setting_int('keep_closed_days'));
  get diagnostics v_deleted = row_count;
  delete from public.room_events_rl e where e.at < now() - interval '1 day';
  delete from public.contact_messages c where c.created_at < now() - interval '1 year';
  delete from public.reports r where r.created_at < now() - interval '1 year';
  delete from public.client_errors e where e.last_at < now() - interval '90 days';
  delete from public.site_counters c where c.day < current_date - 400;
  delete from public.usage_daily u where u.day < current_date - 400;
  delete from public.admin_log l where l.at < now() - interval '2 years';
  delete from public.device_bans b where b.until < now() - interval '30 days';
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

do $$
declare
  f record;
begin
  -- every function this file made: closed first, then opened for exactly who needs it
  for f in
    select p.oid::regprocedure as sig, p.proname as name
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (
      p.proname like 'admin\_%' or p.proname in (
        'default_settings', 'setting', 'setting_int', 'setting_on', 'valid_setting',
        'public_config', 'is_banned', 'is_admin', 'create_room', 'join_room', 'touch_room',
        'create_session', 'note_answer', 'note_call', 'report_error', 'report_room',
        'count_people_now', 'rl_hit', 'room_idle_days', 'delete_idle_rooms'
      )
    )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.name = 'public_config' then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif (f.name like 'admin\_%' and f.name <> 'admin_note') or f.name in (
      'create_room', 'join_room', 'touch_room', 'create_session', 'note_answer', 'note_call',
      'report_error', 'report_room'
    ) then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end;
$$;
