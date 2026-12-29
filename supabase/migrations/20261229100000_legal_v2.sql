-- Second version of the legal pages: the host's key answers for the whole room, the forwarder,
-- voice, the admin panel, reports and the Android app. The same text as apps/web/content/legal.
-- A page that was changed by hand since the first version is left alone.
with next (slug, body) as (values
  ('terms', $legal$These terms are the agreement between you and the operator of PromptAlong. Please read them before you create or join a room. By using PromptAlong you agree to them, to the [Privacy Policy](/privacy) and to the [Acceptable Use Policy](/acceptable-use).

## 1. Who runs PromptAlong

PromptAlong is run by **Shubhranshu Sahu**, an individual based in India ("we", "us"). It was built together with Sidak Kaur Gurpreet Singh Sachdev. You can reach us at [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com) or through the [Contact page](/contact).

## 2. Who may use it

You must be **18 years or older**. When you create or join a room you confirm that you are. PromptAlong is not meant for children, and we delete what we learn was added by someone under 18.

## 3. What PromptAlong is

PromptAlong lets a group write one prompt together, send it to an AI model once, and read the same answer on every screen. It also has a plain group chat ("General") in every room. People in a session can also talk in a voice call. PromptAlong is a website and an Android app; these terms cover both. There are no accounts: your browser gets an anonymous ID the first time you open a room. The service is free.

## 4. Your content

- What you write in PromptAlong (prompts, chat messages, notes, files you attach, your display name) stays yours.
- You allow us to store it and send it to the other people in your room or session, only so the service works. We do not use it for anything else and we do not sell it.
- Everything in a room can be seen by the people in it, and everything in a session by the people in that session and the room's host. Do not add anything you do not want them to see.
- You are responsible for what you add, and for having the right to add it.

## 5. AI models and your keys

- We do not run AI models. Answers come from the model your room chooses: a model that runs in your browser, an AI provider reached with the host's API key, or Ollama on the host's computer.
- When a host adds an API key, **every member's prompts in that room run on it**, under **that provider's** terms and privacy policy. The host is responsible for the key, for who they let into the room, and for any cost on their account with the provider.
- The key is kept in the host's browser. For providers that do not accept calls from a browser, requests pass through our forwarder, which does not store or log them. The [Privacy Policy](/privacy) explains this.
- Answers need the host's browser or app to be open, because the calls are made from there.
- AI answers can be wrong, incomplete or out of date. Check them before you rely on them, and do not treat them as professional (medical, legal, financial or similar) advice.

## 6. Rooms

- The person who creates a room is its **host**. The host can lock the room, add sessions, choose who is in them, remove people, hand the room to someone else, end it and delete it. Before leaving, a host hands the room to someone who is there. If the host is cut off for a minute, the next person in the room becomes host until they return.
- A room **closes after 5 days without use**, or when its host ends it. A closed room is read-only: the people who were in it can still read and export it for **30 days**, and then it is **deleted for good**.
- We keep no backups that you can ask for. Export anything you want to keep.

## 7. Voice

Calls are not recorded. If the host turns on a transcript, everyone in the call is told, and you can keep your own voice out of it. Do not record a call without the consent of everyone in it.

## 8. Acceptable use

Follow the [Acceptable Use Policy](/acceptable-use). We may close a room, delete content or stop a device from creating or joining rooms if it breaks these terms or the law, or puts other people or the service at risk.

## 9. The service is provided "as is"

PromptAlong is a free project run on free hosting plans. We try to keep it working and safe, but we do not promise that it will always be available, fast, free of errors, or that content will never be lost. We may change, limit or stop any part of it at any time.

## 10. Limitation of liability

To the extent the law allows, we are not liable for any indirect or consequential loss, for loss of data, or for anything an AI model writes. Nothing in these terms limits liability that cannot be limited under Indian law.

## 11. Changes to these terms

We may update these terms. The date at the top shows the latest version. If a change matters, we will show a notice in the app. Using PromptAlong after a change means you accept the new terms.

## 12. Law and disputes

These terms are governed by the laws of India. Courts in Nagpur, Maharashtra have jurisdiction over any dispute, unless the law gives you the right to go to another court.

## 13. Contact

Questions about these terms: [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com) or the [Contact page](/contact).
$legal$),
  ('privacy', $legal$This policy explains what PromptAlong stores about you, why, for how long, and what you can ask us to do. We follow India's Digital Personal Data Protection Act, 2023 and its Rules.

## 1. Who is responsible

PromptAlong is run by **Shubhranshu Sahu**, an individual based in India, who decides how your data is used (the "Data Fiduciary"). He is also the **Grievance Officer**: [shubhranshu.248@gmail.com](mailto:shubhranshu.248@gmail.com), or use the [Contact page](/contact).

## 2. The short version

- No accounts, no passwords, no ads, no tracking or analytics cookies. We never sell data.
- **We never store or read your model API keys.** A key is kept only in the browser of the person who added it. Calls go from that browser to the provider, for some providers through our forwarder, which passes them on and keeps nothing (section 5).
- **Nobody at PromptAlong can open your rooms.** The admin panel shows numbers and room details, never prompts, answers, messages or files.
- **Voice calls are not recorded.** They go from browser to browser.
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
| Reports you send about a room or a person: what you picked and wrote            | To act on them                                                                 |
| Errors in the app: a short technical message, the type of page and browser      | To fix them. Never your text, names, room codes or keys                        |
| Daily counts (prompts, answers and how fast they came, models used, calls, rooms) | To show live numbers and to improve the service. Counts only: no content or names |

Our hosts keep short technical logs (such as IP address and browser type) to keep the service secure and working.

## 4. What stays on your device

Your browser keeps your display name, your theme, copies of rooms you opened (so they work offline), your model keys only if you choose to save them, and in-browser model files. We cannot read any of this. Clearing your browser's site data (or the Android app's storage) removes it.

## 5. AI models

- **In-browser models** run on your device; their files are downloaded from Hugging Face. Your prompts do not leave your device.
- **A provider with an API key**: the host adds the key, and it answers for everyone in the room. What any member sends, with the room's context and the conversation, goes from the **host's** browser to the provider the host picked, under that provider's privacy policy. Everyone in the room can see which provider that is.
- Some providers do not accept calls straight from a browser. For those, the call passes through **our forwarder** on Vercel. It hands the request and the key to the provider and the answer back, and it neither stores nor logs them.
- **Ollama** runs on your own computer.

## 6. Voice

- **Calls** go directly between the browsers of the people in the call, encrypted. For that, the browsers in a call learn each other's IP addresses. On some networks the encrypted sound passes through a relay server, which cannot listen to it. We do not record calls.
- **Speaking instead of typing** uses your browser's or phone's own speech recognition. Chrome and Android may send the sound to Google, and Safari to Apple. We do not receive the sound.
- **Transcripts** exist only if the host turns one on, and everyone in the call sees that. The sound then becomes text either through the host's AI provider or through each speaker's own browser. The text is saved in the room like other content. Anyone can keep their own voice out of it.

## 7. Who processes data for us

- **Supabase** (database and live sync, servers in India)
- **Vercel** (hosting the website and the forwarder)
- **Cloudflare** and **Metered** (help the browsers in a voice call find and reach each other)

They process data only to provide these services to us.

## 8. How long we keep it

- Rooms: closed after **5 days** without use (or when the host ends them), then **deleted 30 days later**, with everything in them.
- Anonymous IDs that are in no room: deleted after **30 days**.
- Contact messages and reports: kept for up to **1 year**, then deleted.
- App errors: deleted after at most **90 days**.
- Rate-limit records: deleted after **1 day**.

## 9. Your rights

Under the DPDP Act you can ask us to:

- tell you what personal data we hold about you and how we use it,
- correct or update it,
- **erase** it (for example everything you wrote in a room),
- withdraw your consent (stop using PromptAlong; your data is then deleted on the schedule above, or sooner if you ask),
- nominate someone to act for you if you die or cannot act yourself.

Write to the Grievance Officer through the [Contact page](/contact) (choose "Delete my data" or "Grievance") or by email. Because there are no accounts, tell us the room code and the display name you used. We answer as soon as we can and within **30 days**. If you are not satisfied, you can complain to the **Data Protection Board of India**.

## 10. Children

PromptAlong is for people **18 and older**. We do not knowingly process children's data; if we learn that we have, we delete it.

## 11. Security

Every database table is protected so only the people in a room can read it; live channels are private to the room; connections are encrypted (HTTPS). No system is perfectly secure, so please do not add very sensitive personal data to rooms.

## 12. Changes

If we change this policy, the date at the top changes, and we show a notice in the app when the change matters.
$legal$),
  ('acceptable-use', $legal$PromptAlong is a shared space. These rules keep it safe and fair for everyone, and they are part of the [Terms of Service](/terms).

## Do not use PromptAlong to

- break any law, or help someone else break it;
- share sexual content involving anyone under 18, or any sexual content without the consent of the people in it;
- harass, threaten, bully or impersonate anyone, or post hate against people for who they are;
- share someone else's personal data (phone numbers, addresses, ID numbers, photos) without their permission;
- spread malware, phishing links or spam;
- try to get into rooms you were not invited to, read other people's data, or get around locks, bans, rate limits or other protections;
- overload the service (automated room creation, flooding messages, very large uploads on purpose);
- record a voice call, or turn on a transcript, against the will of the people in it;
- use AI models in a way their providers do not allow, or use someone else's API key without permission;
- pretend that PromptAlong or its makers endorse you.

## If something is wrong

In the room, open the menu and choose **Report a problem**, also for a harmful AI answer. Or write to us through the [Contact page](/contact) with the room code. We cannot open rooms, so describe what happened. Hosts can also remove people from their rooms.

## What we may do

If someone breaks these rules, we may close or delete a room, remove content, or stop a device from creating or joining rooms, with or without notice. If the law requires it, we may pass information to the authorities.
$legal$)
)
update public.legal_pages p
set body = n.body, version = 2, updated_at = now()
from next n
where p.slug = n.slug and p.version = 1;

insert into public.legal_page_versions (slug, version, title, body, saved_at)
select p.slug, p.version, p.title, p.body, p.updated_at
from public.legal_pages p
where p.version = 2
on conflict do nothing;
