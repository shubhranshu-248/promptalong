This policy explains what PromptAlong stores about you, why, for how long, and what you can ask us to do. We follow India's Digital Personal Data Protection Act, 2023 and its Rules.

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
