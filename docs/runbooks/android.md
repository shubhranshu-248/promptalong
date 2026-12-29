# Android app

The app is the same web build as the site inside a Capacitor shell (`apps/android`). Package name:
`com.duscommitlabs.promptalong`. The package name can never change after the first upload.

## Once: the upload key

On your own computer (WSL is fine), signed in to the right GitHub account:

```bash
bash apps/android/scripts/make-key.sh
```

It makes the key, keeps it with its password in `~/promptalong-upload-key`, and stores both in the
repository's secrets. Keep a private copy of that folder. If it is lost, Google can reset an upload
key (Play Console > App integrity).

## Every release

1. The site is live with the version you want.
2. GitHub > **Actions > Android app > Run workflow**, with the version people should see (`1.0.0`).
3. Download the files from the finished run. The `.aab` goes to Google Play; the `.apk` installs
   directly on a phone for a test.
4. Play Console > your app > **Test and release** > create a release and upload the `.aab`.

A site update does not change installed apps. Make a release when rooms or sync change, so app and
site keep speaking the same language.

## Once: room links open in the app

Play Console > **App integrity** > App signing shows the SHA-256 fingerprint of Google's signing key.
Save it in Vercel as `ANDROID_CERT_SHA256` (Production) and redeploy. The site then answers
`/.well-known/assetlinks.json` with it. Until then, room links open in the browser.

## Answers for the store forms

- **Data safety**: collects name (display name), messages and other user content, files, and app
  diagnostics, for app functionality. Voice in calls goes between the people in the call and is not
  collected. Data is encrypted in transit; people can ask for deletion on the Contact page. No ads, no
  sale of data. AI providers receive prompts because the host chose them.
- **Privacy policy**: `https://promptalong.vercel.app/privacy`
- **Account deletion**: the app has no accounts. If the form asks for an address:
  `https://promptalong.vercel.app/contact`
- **Target audience**: 18 and over. **Ads**: no.
- **AI content and user content**: the room menu has "Report a problem" (also for AI answers); hosts
  can remove people; reports arrive in the admin panel.
- **App access**: no login. Say: "Tap Start a room, enter a name. Pick a model that runs on the phone,
  or paste an API key of any provider."
- **Microphone**: used for voice calls and speech to text, only after the person starts one.

## What differs from the site

- Back closes what is open first. Exports open the share sheet. There is no print view.
- Android pauses the microphone and slows the app when it is not on screen, so a host on a phone should
  keep the app open while the room asks.
