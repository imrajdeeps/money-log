# PRD: Hisaab as an Android app (APK), version 2.5.1

**Status:** first step live (2.5.1: the APK, built by GitHub). Native features planned below (A1 to A5), built one at a time; none started.

## The owner's words (10 December 2026)
"can we create a mobile andriod version that can run on the android apk with the help of electorn in the same repo ?", then, after the answer (Electron makes desktop apps only; Capacitor wraps this web app as an Android app), "Plan it and do it".

## What this first step is
The same app, installable from an APK file, in the same repository. No new feature. It opens full screen without a browser around it, works offline from its own files, and syncs with the same Supabase project as the website.

## How
- **Capacitor 8.6.3** (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`): at least two weeks old (9.x came out 30 Nov), and past a critical Android advisory (GHSA-rvm3-566m-v7fv, fixed from 8.4.3). It puts the built web app (`dist`) inside an Android project in `android/`, served from `https://localhost` inside the app.
- **App id** `io.github.imrajdeeps.hisaab`, name *Hisaab*, the app's own icon.
- **Building:** `npm run android:apk` builds the web app, copies it into `android/` (`npm run android:sync`) and makes a debug APK with Gradle, at `android/app/build/outputs/apk/debug/app-debug.apk`. Java 21 and the Android SDK 36 are already on the owner's Mac. The Android version comes from `package.json` (2.5.1 is version code 20501).
- **Built by GitHub Actions** (`android.yml`, the owner's words of 10 Dec: "add a yml file that will auto create a apk for the andriod"): each push to `main` and a run by hand build the APK and keep it as the run's artifact (30 days); a pull request touching the Android app checks that it builds. Signed with the owner's release key from three repository secrets (the key file never in the repository; `*.jks` and `*.keystore` are ignored); without them a test APK, which says it does not update another install. The release build is not debuggable.

## What changes in the app
- **No service worker inside the Android app:** its files are already on the phone, and a service worker there would only keep an old version after an update. The website keeps it.
- **Nothing goes out through Android's backup:** `allowBackup="false"` and `data_extraction_rules.xml` (cloud backup and the move to a new phone, Android 12 on): the payments and the sign-in token stay on the phone, as they do in the browser.
- **Links that leave the phone point at the website** (`publicAppUrl`: invitations, the password reset email, the calendar reminder), never at `https://localhost`.
- **Android's Back** closes an open dialog first (`backInApp`, asked by `MainActivity.java`), then goes back a page, then leaves the app.
- A crash report from the app says *installed app*.
- **Saving a file** (from 2.5.3, step A1 below) goes through Android's own screens; until then it said it was not in the app and saved nothing.
- Nothing else in the code changes. `./` paths, the Content-Security-Policy (the app's own origin is `https://localhost`) and Supabase (any origin is allowed) work as they are.

## Known limits of this first step (each a later step, with its own plan)
- **Fingerprint or face unlock** (passkeys) is not offered in the app: Android's in-app browser has no passkeys. The PIN works. A native plugin replaces it later.
- **Email links** (password reset, sign-in code links) open the website, not the app. Signing in with the password works in the app.
- **Updates:** a new version means a new APK; the app does not update itself like the website.
- **Two apps:** a debug build (the Mac, or GitHub without the release key) is a separate app (`.debug`; named *Hisaab* too since the owner asked on 10 Dec, its version ends in `-debug`), so it never clashes with *Hisaab*, the signed release APK. Builds signed with different keys never update each other; removing an app erases what is only on the phone. A debug build is readable over USB debugging.
- **Not trimmed:** the APK carries the website's service worker file, its manifest and the guide's pictures (about 3 MB); the guide's install and update sections are about the website. The file-sharing paths (`file_paths.xml`) were narrowed in 2.5.3 to the shared calendar file and the receipt camera's folder.
- **The Play Store:** the release key also signs a Play Store bundle later; the listing and a Play Console account ($25 once) come when the owner wants them.

## Native features: the plan (owner's choices of 10 Dec 2026)
The owner: "now with the help of the capacitor we have the apk of the andriod; now we need to plan more things that can only be done natively". Chosen: **the APK from GitHub, not the Play Store**; files and share-in, payments from bank messages, reminders, fingerprint and privacy; a bank message becomes **a draft to confirm**, never a saved payment by itself. After an independent flaw-hunt the owner also chose (same day): **read the inbox when Hisaab opens** (no background listener); drafts for **money spent, money received, transfers between own accounts and autopay notices**; **no move of the sign-in to the Keystore, the widget later**; and **decide after a test** if Play Protect blocks the install. It did (A2a, 11 Dec 2026), and the owner chose **share-in only**: Hisaab does not read the SMS inbox.

**Why not the Play Store.** Google Play lets only default SMS, phone or assistant apps read SMS; its "SMS-based money management" exception is for APKs published before 1 January 2019 (Play Console help, *Use of SMS or Call Log permission groups*, read 10 Dec 2026). A new Hisaab cannot get it. If a Play build is ever wanted, the SMS part is left out of it (a separate build flavour); reading UPI apps' notifications is the usual substitute (Google's rules for that not yet checked).

**Before any of it, outside the code:** the owner makes the release key and its three secrets (README), so the APK on the phone is the signed one, which updates.

**Ground rules for every step.** Each is its own version (numbered when it starts; the investments plan holds 2.6 to 2.8), its own branch and pull request, drawn first where there is a screen, the website unchanged unless said. A new package is named and asked for before it is installed, at least two weeks old and audited; native code that touches messages is our own small plugin in `android/`, not a third-party one. Everything new is off until the owner turns it on and stays on the phone. **Every way into the app (a share, a shortcut, a notification, a link) lands behind the PIN when it is on.** Checked in the emulator (it can receive a made-up SMS: `adb emu sms send`), then on the owner's phone. Made-up messages only in tests and pictures, never the owner's.

### A1. Files, share-in, shortcuts (first: small, closes the gaps) — version 2.5.3
The owner chose (11 Dec 2026): **our own small plugin, no new packages** (`@capacitor/filesystem` would bring `@capacitor/synapse`, a global hook into every plugin, and share-in and shortcuts need our own Java anyway); **ships in 2.5.3**. One plugin, `HisaabNative` (`android/app/src/main/java/.../HisaabNativePlugin.java`), with the page's side in `src/data/nativeBridge.ts`.
- **Saving files works.** A backup goes through Android's *Save to* picker (the create-document screen: the owner picks the folder, so it is really saved; *Backup saved.*). The two calendar files (Plan's and the daily reminder) go to the share sheet (Calendar, Drive, WhatsApp): written to the app's cache (`cache/shared/`), handed over read-only through the FileProvider. A calendar file counts as sent only when an app was picked in the sheet (Android tells the app which one); closing the sheet saves nothing, as in the browser. `file_paths.xml` narrowed to that cache folder and the camera's own folder (the receipt camera writes there). Restore uses the app's file chooser, as before.
- **Share into Hisaab:** from Messages, a bank app or the gallery, *Share*, *Hisaab*. Text (at most 2,000 characters, as `smsFromHash`) is read with `parseMessage` into *Add expense*; a picture (at most 20 MB) opens *Add expense* with it as a receipt photo, copied into the app's cache at once (Android's permission to read it is short-lived) and shrunk as any receipt photo. Receipt photos need sign-in with sync on: without it the picture is not kept and *Add expense* says so. `MainActivity` keeps what was shared until the page asks for it (the app may be starting or already open), so nothing is lost or handed over twice; reopening the app from Recents, or the screen turning, does not hand it over again.
- **Long-press the icon:** *Add expense*, *Add income*, *This month*, in the app's language (the page sets them once it has started, so they appear after the first start).
- Every way in waits behind the PIN, as the `#sms=` address already does.
- No new permission. This is the way bank messages come into Hisaab: A2 cannot be installed (A2a).

### A2a. A test before A2: does Play Protect allow it? — done, blocked
In India, Google's fraud protection can block installing an APK from a browser, chat or file manager when it asks for SMS permissions, and Android 13 on puts some permissions of downloaded apps behind *Allow restricted settings*. The test: a build of Hisaab named *Hisaab SMS test* (its own app id, `.smstest`), the same as 2.5.3 with `READ_SMS` declared and one card that asked for it and showed only a count of messages (branch `spike/a2a-sms-test`, never merged).

**Result (11 December 2026):** in the Android emulator (installed over USB) Android asked and granted the permission. **On the owner's phone, opened from a chat app, Google Play Protect refused to install it:** *App blocked to protect your device* (*This app can request access to sensitive data. This can increase the risk of identity theft or financial fraud.*), with *Got it* as the only button. Google applies this to apps from browsers, messaging apps and file managers alike, so a download from GitHub, signed or not, is blocked the same way.

**The owner's choice (11 December 2026): share-in only.** Not chosen: installing over USB from the Mac for every update (not tried), and switching Play Protect off (not offered: it protects the phone from real fraud apps). Reading the notifications of bank or UPI apps instead is not a way round it: that permission is on the same blocked list.

### A2. Payments that log themselves — not built
Dropped with the A2a result: Hisaab does not ask for any SMS permission. Bank messages come in through A1 (*Share, Hisaab*, read into Add expense) and *Paste a payment message*, both read with `parseMessage`. The design of A2 (drafts to confirm for money spent, received, own transfers and autopay notices; reading the inbox when the app opens) is in this file's history, should Google's rules or the way Hisaab is installed change.

### A3. Reminders that arrive while the app is closed — version 2.5.6
The owner chose (12 Dec 2026): **all four kinds, each with its own switch**; **the daily nudge only on a day nothing was logged**; **amounts hidden on the lock screen by default**; and the package **`@capacitor/local-notifications`** (Capacitor's own, 8.3.1).

**What reminds, and when** (all worked out on the phone, no server):
- **Daily nudge:** at the time already chosen for the daily reminder (21:30 unless changed), *Log today's spending*. Left out on a day you already logged something (a payment or income you added that day, on any device that has synced). Tapping it opens *Add expense*.
- **Card bills:** a credit card's bill with something still to pay, **3 days before** its due day and **on the day**, at 10:00. A bill paid, here or on another device that has synced, is no longer reminded. Tapping it opens the card.
- **Due items:** Plan's due items not marked done, 3 days before and on the day, at 10:00 (the same `DUE_LEAD_DAYS` as the bell). Tapping it opens Plan, *Due*.
- **Repeats to log:** a repeat still to log this month (or next), on its day, at 10:00. Tapping it opens Settings, *Recurring payments* (where the bell's note goes too).
- A part turned off in Settings, Features, reminds of nothing, as in the bell (a card's bill is reminded with Plan off, as in the bell). Dismissing a note in the bell does not stop its reminder; marking it done or paying it does.

**How it is kept right.** The phone sets reminders for the next 7 days and works them out again whenever the app opens, the data changes (a sync included) or a setting changes: all pending reminders are cancelled and set again, so nothing is reminded twice or after it was paid. After them, one last reminder, *Open Hisaab to keep reminders coming*, on the 8th day at the daily nudge's time, so a phone not opened for a week says why the reminders stopped. Android keeps them across a restart (the package sets them again after the phone starts). Erase, and signing out, turn reminders off and cancel them all; a reminder already showing is taken away too. A reminder due a little earlier that Android has not shown yet when the app opens is dropped (you are in Hisaab then anyway).

**Times are not exact.** Each reminder is set as inexact (`isExactNotification: false`; otherwise the package opens Android's *Alarms & reminders* screen to ask), and our manifest takes out the exact-alarm permission the package declares. Android may deliver a reminder up to about an hour late (in the emulator: a window of one hour), longer in deep sleep. The setting says so.

**On the lock screen.** The package marks every reminder *private*, but Android shows a private notification's text on the lock screen unless the phone is set to hide sensitive content. So with *Show amounts in reminders* off (the default), the reminders carry no amounts at all (*Card bill due in 3 days*, *Rent is due to log today*); the amount is one tap away, behind the PIN. Turned on, they say *Blue card: ₹12,400 due in 3 days*. Card and item names are always shown (they are your own words).

**In the app.** Settings, Notifications, a new part **On this phone** (Android app only): *Turn on reminders* (Android 13 on asks permission; if it was refused, or later taken away in Android's settings or by Android after months unused, a line says so and *Allow notifications* asks again or opens Android's settings for Hisaab). Once on: a switch for each kind (all on), the daily nudge's time, *Show amounts in reminders* (off), and a line that times can be a little late. In the app this replaces the calendar-file card; the website keeps the calendar file. These settings stay on this phone (not synced) and Erase clears them (the nudge's time stays: it is also the calendar reminder's time).

**Every way in lands behind the PIN.** A tapped reminder waits, like a share or a shortcut, until the PIN screen is out of the way.

**Not in A3:** a reminder for a group balance, budget, goal or net worth (the bell keeps them); exact times; reminders on the website or an iPhone; snoozing.

**Checks:** the rules for what is reminded, and when, are pure functions with tests (the 7 days, the day already logged, a bill paid, Plan off, the lock-screen texts, the last reminder). In the emulator: permission asked and refused and given, a reminder arrives with the app closed (the clock moved on), tapping it with the PIN on, a restart of the phone, Erase cancelling them.

### A4. Fingerprint and privacy
- **Fingerprint or face through Android** (`androidx.biometric`, our own plugin; the phone's screen lock as the fallback where Android allows it), in the same App lock row as on the website; the PIN still works. Its setting is a field of its own in the lock settings, with `cleanLock` taught to keep it.
- **Hide in Recents** (a switch, off to start with): on Android 13 on, the app's picture in Recents is blank but screenshots still work, since the owner shares them; a second switch blocks screenshots too (Android's secure flag) for those who want it.
- **Not doing:** moving the sign-in to the Keystore (it already sits in the app's private storage with backup off; another app cannot read it, and it would risk signing the owner out). **Later:** the home-screen widget, once the rest works.

### A5. Updates and links (after A1 to A4, or when sharing the app with others)
- **The app says when a newer APK exists:** the website publishes a small `version.json` (version, version code, the APK's address and its SHA-256); the app reads it at most once a day (allowed in the app's Content-Security-Policy only) and shows *Hisaab 2.x.y is ready: Download*, which opens the browser. The APK itself is attached to a public GitHub Release by the workflow (it needs permission to write releases); Android refuses an update not signed with the same key. Whether a public SMS-reading APK is fine to publish is asked first.
- **Invite and reset links open the app** (Android App Links): `assetlinks.json` at `https://imrajdeeps.github.io/.well-known/` in a second repository, `imrajdeeps.github.io` (made by the owner or with their yes), with a `.nojekyll` file so GitHub Pages serves the folder, listing both keys and only the invite and reset paths.
- **Not planned:** the Play Store; push notifications when someone else adds an expense (a server and Firebase).

### Order and what each needs from the owner
| Step | Packages to approve | Android permission | From the owner |
|---|---|---|---|
| A1 | none (our own plugin) | none | try saving and sharing on the phone |
| A2a | none | read SMS (test build only) | done: blocked by Play Protect on the owner's phone |
| A2 | — | — | not built (owner's choice: share-in only) |
| A3 | `@capacitor/local-notifications` | show notifications | which reminders, at what times |
| A4 | `androidx.biometric` (Google's Android library) | none | — |
| A5 | none | none | yes to public releases; the second repository |

## Checks
- `npm run check`, `npm test`, and tests that inside the Android app the service worker is not registered, a file that cannot be saved answers `failed`, and only the plugin's own shapes of a share are used.
- The APK builds and runs in the Android emulator (read-only, so the emulator keeps nothing): it opens offline, *Download backup* gives the message and records nothing, Back closes a dialog, App lock offers the PIN only and asks for it again after time away, no Content-Security-Policy errors. Not checked: signing in and syncing (the live account is not used for checks), a real phone.
