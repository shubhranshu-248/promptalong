-- Legal pages, terms acceptance, the contact form and the home page's live numbers (ADR-013,
-- Phase 13).
--
--   * legal_pages: Terms of Service, Privacy Policy, Acceptable Use Policy as Markdown. Anyone
--     may read them (the site builds them into static pages); only the admin panel (Phase 14)
--     changes them. Every saved version is kept in legal_page_versions.
--   * terms_acceptance: who confirmed "18 or older" and accepted which terms version, and when.
--   * contact_messages: the Contact page (contact, grievance, delete-my-data). Nobody can read
--     them except the admin panel (Phase 14).
--   * site_counters + public_stats(): counts only (rooms open now, people in rooms now, rooms
--     started and prompts sent this week) for the home page. No names, codes or content.

-- ---------------------------------------------------------------------------------------------
-- Rate limits: new kinds
-- ---------------------------------------------------------------------------------------------

alter table public.room_events_rl drop constraint room_events_rl_kind_check;
alter table public.room_events_rl add constraint room_events_rl_kind_check
  check (kind in ('create', 'join', 'contact', 'send', 'terms'));

-- ---------------------------------------------------------------------------------------------
-- Legal pages
-- ---------------------------------------------------------------------------------------------

create table public.legal_pages (
  slug text primary key check (slug in ('terms', 'privacy', 'acceptable-use')),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 100000),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.legal_page_versions (
  id bigint generated always as identity primary key,
  slug text not null references public.legal_pages (slug) on delete cascade,
  version integer not null,
  title text not null,
  body text not null,
  saved_at timestamptz not null default now(),
  saved_by uuid,
  unique (slug, version)
);

alter table public.legal_pages enable row level security;
alter table public.legal_page_versions enable row level security;
revoke all on table public.legal_pages from anon, authenticated;
revoke all on table public.legal_page_versions from anon, authenticated;

insert into public.legal_pages (slug, title, body) values
  ('terms', 'Terms of Service', $legal$These terms are the agreement between you and the operator of PromptAlong. Please read them before you create or join a room. By using PromptAlong you agree to them, to the [Privacy Policy](/privacy) and to the [Acceptable Use Policy](/acceptable-use).

## 1. Who runs PromptAlong

PromptAlong is run by **Shubhranshu Sahu**, an individual based in India ("we", "us"). It was built together with Sidak Kaur Gurpreet Singh Sachdev. You can reach us at [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com) or through the [Contact page](/contact).

## 2. Who may use it

You must be **18 years or older**. When you create or join a room you confirm that you are. PromptAlong is not meant for children, and we delete what we learn was added by someone under 18.

## 3. What PromptAlong is

PromptAlong lets a group write one prompt together, send it to an AI model once, and read the same answer on every screen. It also has a plain group chat ("General") in every room. There are no accounts: your browser gets an anonymous ID the first time you open a room. The service is free.

## 4. Your content

- What you write in PromptAlong (prompts, chat messages, notes, files you attach, your display name) stays yours.
- You allow us to store it and send it to the other people in your room or session, only so the service works. We do not use it for anything else and we do not sell it.
- Everything in a room can be seen by the people in it, and everything in a session by the people in that session and the room's host. Do not add anything you do not want them to see.
- You are responsible for what you add, and for having the right to add it.

## 5. AI models and your keys

- We do not run AI models. Answers come from the model your room chooses: a model that runs in your browser, a provider you reach with your own API key, or Ollama on your own computer.
- When you use your own key, your browser talks to that provider directly, under **that provider's** terms and privacy policy. You are responsible for your key, for keeping it safe and for any cost on your account with that provider. Your key never reaches us.
- AI answers can be wrong, incomplete or out of date. Check them before you rely on them, and do not treat them as professional (medical, legal, financial or similar) advice.

## 6. Rooms

- The person who creates a room is its **host**. The host can lock the room, add sessions, choose who is in them, remove people, hand the room to someone else, end it and delete it. Before leaving, a host hands the room to someone who is there. If the host is cut off for a minute, the next person in the room becomes host until they return.
- A room **closes after 5 days without use**, or when its host ends it. A closed room is read-only: the people who were in it can still read and export it for **30 days**, and then it is **deleted for good**.
- We keep no backups that you can ask for. Export anything you want to keep.

## 7. Acceptable use

Follow the [Acceptable Use Policy](/acceptable-use). We may close a room, delete content or stop a device from creating or joining rooms if it breaks these terms or the law, or puts other people or the service at risk.

## 8. The service is provided "as is"

PromptAlong is a free project run on free hosting plans. We try to keep it working and safe, but we do not promise that it will always be available, fast, free of errors, or that content will never be lost. We may change, limit or stop any part of it at any time.

## 9. Limitation of liability

To the extent the law allows, we are not liable for any indirect or consequential loss, for loss of data, or for anything an AI model writes. Nothing in these terms limits liability that cannot be limited under Indian law.

## 10. Changes to these terms

We may update these terms. The date at the top shows the latest version. If a change matters, we will show a notice in the app. Using PromptAlong after a change means you accept the new terms.

## 11. Law and disputes

These terms are governed by the laws of India. Courts in Nagpur, Maharashtra have jurisdiction over any dispute, unless the law gives you the right to go to another court.

## 12. Contact

Questions about these terms: [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com) or the [Contact page](/contact).
$legal$),
  ('privacy', 'Privacy Policy', $legal$This policy explains what PromptAlong stores about you, why, for how long, and what you can ask us to do. We follow India's Digital Personal Data Protection Act, 2023 and its Rules.

## 1. Who is responsible

PromptAlong is run by **Shubhranshu Sahu**, an individual based in India, who decides how your data is used (the "Data Fiduciary"). He is also the **Grievance Officer**: [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com), or use the [Contact page](/contact).

## 2. The short version

- No accounts, no passwords, no ads, no tracking or analytics cookies. We never sell data.
- **Your model API keys never reach us.** They stay in your browser, and calls with them go straight from your browser to the provider you chose.
- Room content is kept only while the room is used, and deleted 30 days after the room closes.

## 3. What we store

| What                                                                            | Why                                                                            |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| An anonymous ID for your browser                                                | So rooms know it is you when you come back                                     |
| The display name you type                                                       | To show who wrote what                                                         |
| Room content: prompts, answers, chat messages, notes and files you attach, pins | To share them with the people in your room and keep the room between visits    |
| Room details: code, name, host, who is in it, when it was last used             | To run rooms, sessions and host rules                                          |
| That you confirmed you are 18+ and accepted the terms (version and time)        | To show you agreed                                                             |
| What you send through the Contact page: name, email, message                    | To answer you                                                                  |
| Daily counts (how many prompts were sent, how many rooms are open)              | To show live numbers on the home page. Counts only: no content, names or codes |

Our hosts keep short technical logs (such as IP address and browser type) to keep the service secure and working.

## 4. What stays on your device

Your browser keeps your display name, your theme, copies of rooms you opened (so they work offline), your model keys only if you choose to save them, and in-browser model files. We cannot read any of this. Clearing your browser's site data removes it.

## 5. AI models

- **In-browser models** run on your device; their files are downloaded from Hugging Face. Your prompts do not leave your device.
- **Your own key**: your prompt, the room's context and the conversation go from your browser to the provider you picked (for example OpenRouter, Groq, Google AI Studio or OpenAI), under that provider's privacy policy.
- **Ollama** runs on your own computer.

## 6. Who processes data for us

- **Supabase** (database and live sync, servers in India)
- **Vercel** (hosting the website)

They process data only to provide these services to us.

## 7. How long we keep it

- Rooms: closed after **5 days** without use (or when the host ends them), then **deleted 30 days later**, with everything in them.
- Anonymous IDs that are in no room: deleted after **30 days**.
- Contact messages: kept for up to **1 year**, then deleted.
- Rate-limit records: deleted after **1 day**.

## 8. Your rights

Under the DPDP Act you can ask us to:

- tell you what personal data we hold about you and how we use it,
- correct or update it,
- **erase** it (for example everything you wrote in a room),
- withdraw your consent (stop using PromptAlong; your data is then deleted on the schedule above, or sooner if you ask),
- nominate someone to act for you if you die or cannot act yourself.

Write to the Grievance Officer through the [Contact page](/contact) (choose "Delete my data" or "Grievance") or by email. Because there are no accounts, tell us the room code and the display name you used. We answer as soon as we can and within **30 days**. If you are not satisfied, you can complain to the **Data Protection Board of India**.

## 9. Children

PromptAlong is for people **18 and older**. We do not knowingly process children's data; if we learn that we have, we delete it.

## 10. Security

Every database table is protected so only the people in a room can read it; live channels are private to the room; connections are encrypted (HTTPS). No system is perfectly secure, so please do not add very sensitive personal data to rooms.

## 11. Changes

If we change this policy, the date at the top changes, and we show a notice in the app when the change matters.
$legal$),
  ('acceptable-use', 'Acceptable Use Policy', $legal$PromptAlong is a shared space. These rules keep it safe and fair for everyone, and they are part of the [Terms of Service](/terms).

## Do not use PromptAlong to

- break any law, or help someone else break it;
- share sexual content involving anyone under 18, or any sexual content without the consent of the people in it;
- harass, threaten, bully or impersonate anyone, or post hate against people for who they are;
- share someone else's personal data (phone numbers, addresses, ID numbers, photos) without their permission;
- spread malware, phishing links or spam;
- try to get into rooms you were not invited to, read other people's data, or get around locks, bans, rate limits or other protections;
- overload the service (automated room creation, flooding messages, very large uploads on purpose);
- use AI models in a way their providers do not allow, or use someone else's API key without permission;
- pretend that PromptAlong or its makers endorse you.

## If something is wrong

Write to us through the [Contact page](/contact) with the room code. Hosts can also remove people from their rooms.

## What we may do

If someone breaks these rules, we may close or delete a room, remove content, or stop a device from creating or joining rooms, with or without notice. If the law requires it, we may pass information to the authorities.
$legal$)
;

insert into public.legal_page_versions (slug, version, title, body, saved_at)
select p.slug, p.version, p.title, p.body, p.updated_at from public.legal_pages p;

-- Every legal page, for the site's build and its pages (anyone may read them).
create function public.list_legal_pages()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'slug', p.slug,
        'title', p.title,
        'body', p.body,
        'version', p.version,
        'updated_at', p.updated_at
      )
      order by p.slug
    ),
    '[]'::jsonb
  )
  from public.legal_pages p;
$$;

-- ---------------------------------------------------------------------------------------------
-- 18+ and the terms
-- ---------------------------------------------------------------------------------------------

create table public.terms_acceptance (
  uid uuid not null references auth.users (id) on delete cascade,
  version text not null check (char_length(version) between 1 and 32),
  adult boolean not null check (adult),
  accepted_at timestamptz not null default now(),
  primary key (uid, version)
);

alter table public.terms_acceptance enable row level security;
revoke all on table public.terms_acceptance from anon, authenticated;

-- Records that the caller confirmed "I am 18 or older and I agree to the Terms and the Privacy
-- Policy" for this terms version.
create function public.accept_terms(p_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_version is null or p_version !~ '^[0-9A-Za-z.-]{1,32}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if exists (
    select 1 from public.terms_acceptance t where t.uid = v_uid and t.version = p_version
  ) then
    return jsonb_build_object('ok', true);
  end if;
  if not public.rl_hit(v_uid, 'terms', 20) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.terms_acceptance (uid, version, adult) values (v_uid, p_version, true)
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Contact page
-- ---------------------------------------------------------------------------------------------

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  uid uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('contact', 'grievance', 'deletion')),
  name text not null check (char_length(name) between 1 and 80),
  email text not null check (char_length(email) between 3 and 254),
  message text not null check (char_length(message) between 10 and 4000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now()
);

alter table public.contact_messages enable row level security;
revoke all on table public.contact_messages from anon, authenticated;

create function public.submit_contact(p_kind text, p_name text, p_email text, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public.clean_line(p_name, 80);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_message text := btrim(coalesce(p_message, ''));
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_kind is null or p_kind not in ('contact', 'grievance', 'deletion')
    or v_name = ''
    or char_length(v_email) > 254
    or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    or char_length(v_message) not between 10 and 4000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if not public.rl_hit(v_uid, 'contact', 5) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.contact_messages (uid, kind, name, email, message)
  values (v_uid, p_kind, v_name, v_email, v_message);
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Live numbers for the home page (counts only)
-- ---------------------------------------------------------------------------------------------

create table public.site_counters (
  day date primary key default current_date,
  sends integer not null default 0 check (sends >= 0)
);

alter table public.site_counters enable row level security;
revoke all on table public.site_counters from anon, authenticated;

-- Counts one Send in an open room by someone who has a seat in it (at most 600 an hour each).
create function public.note_send(p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_room_member(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;
  if not public.is_room_open(p_room) then
    return jsonb_build_object('ok', false, 'reason', 'closed');
  end if;
  if not public.rl_hit(v_uid, 'send', 600) then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.site_counters (day, sends) values (current_date, 1)
  on conflict (day) do update set sends = public.site_counters.sends + 1;
  return jsonb_build_object('ok', true);
end;
$$;

create function public.public_stats()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'rooms_open_now', (
      select count(distinct m.room_id)
      from public.room_members m
      join public.rooms r on r.id = m.room_id and r.closed_at is null
      where m.removed_at is null
        and m.left_at is null
        and m.last_seen_at > now() - interval '90 seconds'
    ),
    'people_now', (
      select count(*)
      from public.room_members m
      join public.rooms r on r.id = m.room_id and r.closed_at is null
      where m.removed_at is null
        and m.left_at is null
        and m.last_seen_at > now() - interval '90 seconds'
    ),
    'rooms_this_week', (
      select count(*) from public.rooms r where r.created_at > now() - interval '7 days'
    ),
    'prompts_this_week', (
      select coalesce(sum(c.sends), 0)
      from public.site_counters c
      where c.day > current_date - 7
    )
  );
$$;

-- ---------------------------------------------------------------------------------------------
-- Clean-up: also contact messages older than a year and counters older than 400 days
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
  delete from public.contact_messages c where c.created_at < now() - interval '1 year';
  delete from public.site_counters c where c.day < current_date - 400;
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

revoke execute on function public.list_legal_pages() from public;
grant execute on function public.list_legal_pages() to anon, authenticated;
revoke execute on function public.public_stats() from public;
grant execute on function public.public_stats() to anon, authenticated;
revoke execute on function public.accept_terms(text) from public, anon;
grant execute on function public.accept_terms(text) to authenticated;
revoke execute on function public.submit_contact(text, text, text, text) from public, anon;
grant execute on function public.submit_contact(text, text, text, text) to authenticated;
revoke execute on function public.note_send(uuid) from public, anon;
grant execute on function public.note_send(uuid) to authenticated;
revoke execute on function public.delete_idle_rooms() from public, anon, authenticated;
