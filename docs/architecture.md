# Architecture

PromptAlong is a client-heavy single-page app. Several people edit one prompt together, one
person presses Send, and everyone sees the same answer stream in. This page summarises the
design decisions; each section names the part of the code that owns it.

## Stack

| Layer         | Choice                                                                                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace     | pnpm workspaces (`apps/*`, `packages/*`)                                                                                                             |
| Language      | TypeScript, strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)                                                              |
| App           | Vite + React 19, React Router with lazy routes (`/`, `/new`, `/r/:code`, `/about`, legal pages, `/contact`); public pages pre-rendered at build time |
| Styling       | Tailwind CSS v4 on top of CSS variables generated from `packages/ui/src/tokens/tokens.json`                                                          |
| UI primitives | Radix UI (added with the first dialogs and menus)                                                                                                    |
| Shared state  | Yjs (CRDT) + y-protocols awareness, y-indexeddb for local persistence                                                                                |
| Prompt editor | TipTap (ProseMirror) + y-prosemirror                                                                                                                 |
| Backend       | Supabase free tier: Realtime broadcast, Postgres with row-level security, anonymous auth                                                             |
| Hosting       | Vercel Hobby, static build with an SPA rewrite                                                                                                       |
| Tests         | Vitest, Testing Library, Playwright (several browser contexts per test), axe-core                                                                    |
| Fonts         | Space Grotesk, Inter, JetBrains Mono, self-hosted via @fontsource (SIL OFL 1.1)                                                                      |

Everything runs on free tiers. Dependencies are limited to permissive licences, checked in CI by
`scripts/check-licenses.mjs`.

## Packages

```
apps/web            the app: landing, lobby, room, admin panel, server functions (api/)
apps/android        the Android app: the same web build, packed with Capacitor
packages/core       room document model, provenance, history, context assembly
packages/providers  one provider interface; mock, bring-your-own-key, in-browser and local backends
packages/ui         design tokens and shared components
packages/config     TypeScript, ESLint, Prettier and Tailwind presets
supabase/           migrations and RLS policies
e2e/                Playwright tests
```

## Realtime

- One Yjs document per room holds the prompt (a ProseMirror fragment), the room settings and the
  people list; each session has its own document with its prompt, turns and context items. No secrets are ever stored in it.
- `packages/core/src/sync` keeps the document and awareness in sync over a small broadcast
  `Transport` interface:
  - joining or reconnecting peers exchange state vectors in both directions, so edits made offline
    are merged in, never overwritten;
  - local edits are batched every 50 ms (100 ms with more than three people) into one update with a
    per-sender sequence number; broadcast delivery is at-most-once, so a gap in a sender's sequence
    triggers a targeted re-sync, and a light re-sync runs every 20 s (nobody answers when nothing
    is missing);
  - cursors, selections, names and "typing / selecting" come from y-protocols awareness, at most
    one message per 100 ms per person. The people list is built from awareness too.
- Transports (`apps/web/src/realtime`):
  - **Supabase Realtime broadcast** on the private channel `room:{room id}`, open only to people
    with a seat (supabase-js is lazy-loaded);
  - a **local relay** (`scripts/dev-relay.mjs`) with the same broadcast behaviour, used in
    development and by the end-to-end tests, so CI needs no hosted service;
  - **this device only** when neither is configured.
- Every room is also stored in the browser with y-indexeddb, so typing continues offline and syncs
  when the connection returns. The editor appears once the local copy has loaded and the first sync
  has answered, so nobody starts typing into an outdated document.
- Colour slots (1-16) are handed out in join order. Each browser picks only its own slot from what it
  sees, with one shared tie-break (earlier visit first, then id), so simultaneous joins never keep the
  same colour. The seventeenth person sees "room full".
- Room settings that everyone must see at once (name, "who can Send") live in the document; who
  may join, lock, remove and delete is decided by the database (see Rooms and access).

### Editor binding

- TipTap (ProseMirror) bound to Yjs with upstream `y-prosemirror` through a small extension
  (`apps/web/src/room/yjs-collaboration.ts`): shared content, remote carets with name labels, and an
  undo that only reverts the current person's edits.
- A room starts with one paragraph that already holds one shared text node. If every editor created
  its own first text node, people typing their first letters at the same moment could see letters
  duplicated when the editor merges neighbouring text nodes.
- The editor component never re-renders while someone is typing (React re-renders would call
  `setOptions` in the middle of ProseMirror handling a keystroke).

## Models and keys

`packages/providers` exposes one interface:

```ts
interface Provider {
  kind: 'mock' | 'byok' | 'webllm' | 'ollama';
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  listModels(): Promise<ModelInfo[]>;
  buildRequestBody(req: ChatRequest): string; // the exact bytes shown in the context panel
  stream(body: string, signal: AbortSignal): AsyncIterable<StreamChunk>;
}
```

- **Mock**: scripted, deterministic streams with no network, for automated tests only. Builds for
  tests include it (`VITE_TEST_MODEL=1`); the site's own build does not. New rooms start with the
  smallest in-browser model.
- **API key**: any provider in the catalog (`packages/providers/src/catalog`), or any address that
  speaks one of the two common formats, streamed over `fetch`.
- **In-browser**: a WebGPU model, lazy-loaded and run in a worker.
- **Local**: a model server on `localhost`.

A person's key is stored only in their own browser (IndexedDB, encrypted at rest with a
non-extractable key), never in the room document, the database, URLs, logs or exports. The
room only records `{ kind, model, endpoint, setBy }`. Only the host's browser calls the model;
it appends the answer to the turn's shared text every ~150 ms, so everyone sees one stream (and
late joiners the answer so far) without anyone sharing a key.

### One key for the room (ADR-014)

- Only the host adds a key. A member's Send writes an _ask_ into the session document; the host's
  page (`room/host-desk.ts`) takes it, checks who may send, calls the model with the host's key and
  answers in the member's name. The key never leaves the host's browser, so the host's page must be
  open: without a host, Send says so. Timers run in a worker, so a tab in the background still works.
- Providers that refuse calls from web pages go through `api/relay.ts`: a streaming forwarder for
  signed-in users, to an allow-list of hosts (or a public https address for a custom provider). It
  stores and logs nothing.
- Long conversations: older turns are condensed into notes by the same model, then shortened, then
  left out, so a session goes on past the model's window (`packages/core/src/history`). The panel
  says what was shortened.

### One stream at a time

- A send lock in the room document (sender, turn, heartbeat every 2 s). Others treat it as gone
  after 10 s without a heartbeat and mark the turn interrupted; a sender who closes the page does
  that at once.
- With others online the sender waits ~300 ms after taking the lock and only calls the model if
  the lock is still theirs, so two Sends at the same moment never both reach a model.
- Anyone can press Stop: the sender's browser cancels the request and the answer so far is kept.

## Provenance

- Text typed by each person carries an `author` mark in the editor, so the prompt always shows
  who wrote what.
- Each Send freezes a turn: the prompt text with author ranges, the context items included, the
  model, the SHA-256 of the exact request body, and the answer.
- Compare sends an earlier prompt, with the same context and history, to a second model and shows
  both answers side by side.

## Context and token budget

- Each person can attach notes, snippets and `.txt` / `.md` files (text only, UTF-8, up to 1 MB
  each, 6 MB per room). Files are read in the browser; the text goes into the room document. Each
  item is its own map, so including or excluding it (anyone can, and the room sees who did) never
  re-sends its text. The owner can edit an item; the owner or the host can remove it.
- One pure function, `assemble` (`packages/core/src/context`), builds the request in a fixed order:
  one leading system message holding the optional room line and every included item in creation
  order, each as `[context: {title} · {owner}]` + new line + text, separated by a blank line; then
  the session's history; then the draft prompt. With no room line and nothing included there is no
  system message. Owner names are read from the room document only, so every browser builds the
  same bytes.
- The Payload tab and Send call the same two functions (`assembleRoom`, then the provider's
  `buildRequestBody`): the string shown is the string posted. Its SHA-256 is shown in the panel
  and stored on the turn as `requestHash`. Each turn also freezes the context it used (title,
  owner, size, tokens, SHA-256 of the text) and the room line.
- Token counts run in a Web Worker (`gpt-tokenizer`, o200k_base), loaded on first use and cached
  per text. They are exact for models that use that encoding; a model running in the browser is
  counted with its own tokenizer once it is started; everything else is marked "about".
- Budget = context window - room kept for the answer (1,024 tokens, or a quarter of a small
  window). The bar shows prompt + history and each person's context. A draft that is too long by
  itself turns Send off with "remove about N tokens"; nothing is trimmed silently.

## Rooms and access

- Identity: on first use the browser signs in anonymously (Supabase Anonymous Sign-Ins), which
  gives it a real user id without an email. That id is the participant id on everything the
  person writes.
- Rooms have a 6-character code from a 31-character alphabet without look-alike characters
  (`packages/core/src/room-code.ts`) and hold up to 16 people.
- The database (`supabase/migrations`): `rooms`, `room_members`, `room_snapshots` and a rate-limit
  table. Row-level security is on for every table: members can read their own room's rows and
  nobody writes a table directly. Every write goes through SQL functions that check the caller
  (`create_room`, `join_room`, `touch_room`, `leave_room`, `set_room_locked`, `remove_member`,
  `transfer_host`, `delete_room`, `save_snapshot`, `load_snapshot`).
- `join_room` refuses when the room does not exist, the person was removed, the room is locked
  (people who already have a seat may come back) or 16 people are active. A seat is active for
  90 seconds after its last heartbeat (`touch_room`, every 30 seconds). Limits per person: 5 new
  rooms and 30 counted join attempts an hour.
- The live channel is private: policies on `realtime.messages` let only people with a seat receive
  and send on `room:{id}`.
- The host can lock the room, remove a person (for good), hand the room to someone else, or
  delete it. The room document mirrors lock, removals and deletion so everyone sees them at once;
  a browser that sees itself removed asks the server before leaving, so a mark written by someone
  else does nothing.
- Snapshots: the person who has been in the room longest saves the whole document 10 seconds after
  a change, at least every 30 seconds while changes keep coming, and when they leave. A joiner
  loads the snapshot, so a room opens with its content when nobody else is online.
- Every room has two sessions from the start: **General**, a plain group chat (messages,
  replies, reactions, @mentions; no model), and a session named after the room, the shared prompt
  everyone is in. The host adds more; sessions are never deleted. "Use as context" copies a chat
  message, with its author, into the room's session.
- Host rules: the host hands the room to someone before leaving. If the host is gone for 60
  seconds, the earliest-joined person still here takes over at their next heartbeat (the host
  beats every 15 seconds, everyone else every 30); when the old host returns after such a pass,
  they get it back. A hand-over is final.
- The host can end a room: it becomes read-only (people who were in it can open and export it;
  nobody new joins; the channels pass nothing on) and is deleted 30 days later. A room nobody used
  for 5 days closes the same way (`delete_idle_rooms`, daily with pg_cron when it is enabled, and
  checked whenever the room is opened).
- One interface, three backends (`apps/web/src/backend`): the Supabase project, the local relay
  with the same rules in memory (development and tests need no hosted service), and "this device
  only" when nothing is configured.

## Voice (ADR-016)

- A call belongs to one session and holds up to 5 people, each connected to each other
  (`apps/web/src/voice`). Offers and answers travel over the session's private channel (message type
  `rtc`, for one page); the page with the smaller id offers, and repeats until it is answered.
  The call lives in the page, not the session view, so it goes on while its person reads elsewhere.
- `api/ice.ts` gives signed-in users the STUN server and, when `METERED_DOMAIN` and
  `METERED_API_KEY` are set, relay servers for strict networks.
- Mute and removal by the host are messages the receiving page checks against the room's host.
- Dictation uses the browser's (or Android's) speech recognition, with a preview before anything
  goes into the prompt.
- A transcript runs only while the host has it on and is in the call. With a Groq or OpenAI key the
  host's page turns each voice into text; otherwise every speaker's browser does its own. People who
  opt out are never listened to. It ends as a context item.

## Admin panel (ADR-015)

- `/pa-control` (not linked, not indexed) needs a Supabase user listed in `public.admins`, with the
  second sign-in step once it is set up. Every number and action is a SQL function that checks
  `is_admin()`; actions are logged in `admin_log`.
- It shows rooms by their details and numbers. No function returns room content, not even for a
  reported room.
- Switches (create, join, voice, maintenance), limits, texts and the announcement are rows in
  `app_settings`; the site reads the public ones with `public_config()`, and the database applies
  the gates itself.
- See [runbooks/admin.md](runbooks/admin.md).

## Android app (ADR-017)

The app is this site's own build inside a Capacitor shell, so both are the same product from the same
code. `src/native.ts` tells them apart where they must differ: links use the site's address, exports
open the share sheet, speech uses `SpeechPlugin.java`. `.github/workflows/android.yml` builds it. See
[runbooks/android.md](runbooks/android.md).

## Export

A session, or the whole room, exports as PDF, Markdown or JSON (prompt segments with authors,
context, model, request hash), with or without context and author names. It is built in the
browser from the room document, which never holds a model key.

## Public pages

There is no live demo (removed in Phase 13, ADR-013). The home page, About, the Terms of Service,
the Privacy Policy, the Acceptable Use Policy and Contact are rendered to HTML at build time with
React Router's static handler (`src/entry-server.tsx`, `scripts/prerender.mjs`); each file carries
its route data, and `main.tsx` hydrates it after loading the matched route's code. The legal pages'
text lives in the database (`legal_pages`, read with `list_legal_pages()` during the build; the
repository copy in `apps/web/content/legal` is the fallback and the first version). The home page's
live strip reads aggregate counts from `public_stats()`; Sends are counted by `note_send()`.

## Answers

Answers are shown as formatted text by a small Markdown reader (`apps/web/src/room/markdown.ts`):
paragraphs, headings, lists, quotes, code, tables, bold / italic / inline code and http(s) links.
It builds React elements, never HTML strings, so nothing in an answer can add markup or scripts,
and it reads half-written input while an answer streams (an unclosed `**` stays text until the
rest arrives; a table appears once its separator row has).

## Security headers

`apps/web/vercel.json` sends a Content-Security-Policy (scripts only from the site itself, plus
WebAssembly for the in-browser model; connections only to Supabase, the key providers that
answer web pages,
Ollama on localhost and the in-browser model's download hosts; no framing, no plugins),
`X-Frame-Options`, `nosniff`, a strict referrer policy, HSTS and a same-origin opener policy.
`vite preview` sends the same headers, so every end-to-end test runs under the production policy.

## Quality gates

Every pull request runs: no-trace check, licence allow-list, ESLint, Prettier, TypeScript, Vitest,
production build, first-load JS budget, and Playwright end-to-end tests over the local relay: two to
four people typing at once (no lost or duplicated characters), a network cut and reconnect, reload
and late join, per-person undo, keystroke-to-other-screen latency, the 16-person limit, payload
equality (the panel's string is the intercepted request body and hashes to the stored request
hash), a context toggle reaching everyone in under a second, and axe accessibility checks.

Performance budgets:

- first-load JS under 200 KB gzip (model runtime and tokenizer are lazy);
- keystroke to remote cursor under 300 ms;
- a streamed token visible to everyone in under 1 s;
- Lighthouse score of 90 or more.

## Deployment

The app is a static build on Vercel (`apps/web/vercel.json`: SPA rewrite, long-lived cache for
hashed assets, security headers). `main` deploys to production at
[promptalong.vercel.app](https://promptalong.vercel.app); every pull request gets a preview.
The Supabase project (free tier, Mumbai) holds rooms and snapshots and carries the live channels.
Moving to another address is described in [runbooks/deploy.md](runbooks/deploy.md).
