# Admin panel

The panel is at `/pa-control` on the site. Nothing links to it and search engines are told to skip
it, but its protection is the login, not the address.

## Make the login (once)

1. Supabase dashboard > **Authentication > Users > Add user > Create new user**. Enter your email and
   a long password you use nowhere else, and tick **Auto confirm user**.
2. Supabase dashboard > **SQL Editor**, with your own email in place of the example:

   ```sql
   insert into public.admins (uid)
   select id from auth.users where email = 'you@example.com';
   ```

3. Open `/pa-control`, sign in, and set up the second step under **Account** with an authenticator
   app. From then on the password alone is not enough: the database refuses it too.

To remove an admin: `delete from public.admins where uid = '...';`

Lost the authenticator app: delete the factor in the Supabase dashboard (the user's page under
Authentication > Users), sign in with the password and set it up again.

## What it can and cannot do

- It shows numbers, rooms by their details (code, name, people, times, size), people, reports,
  contact messages, app errors, speed, limits and the log of admin actions.
- It can close, reopen or delete a room, stop a device from joining, switch parts of the site off,
  change limits and texts, show an announcement and edit the legal pages.
- It never shows what is inside a room: no prompts, answers, chat messages, files or calls. The
  database has no function that returns them, also for reported rooms.

Settings work at once. Texts that are built into the public pages (the credit line, About, the legal
pages) show after the next build. To start that build from the panel: Vercel > project > Settings >
Git > **Deploy Hooks**, make one for `main`, and save its address as the environment variable
`DEPLOY_HOOK_URL` (Production, Sensitive).

## Voice on strict networks

Calls work without any setting on most networks. Some offices, campuses and mobile networks need a
relay server:

1. Make a free account at metered.ca (500 MB a month on the free plan) and create a TURN credential.
2. Vercel > project > Settings > Environment Variables, Production: `METERED_DOMAIN`
   (`yourname.metered.live`) and `METERED_API_KEY` (the credential's API key, Sensitive). Redeploy.
