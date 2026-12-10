# PRD: Hisaab as an Android app (APK), version 2.5.1

**Status:** first step built (2.5.1) and checked in the Android emulator; native features come one at a time after it.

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
- **Saving a file says it is not in the app yet** and saves nothing (`saveFile` answers `unavailable`), so a backup is not recorded as made and a calendar file's events are not marked as sent.
- Nothing else in the code changes. `./` paths, the Content-Security-Policy (the app's own origin is `https://localhost`) and Supabase (any origin is allowed) work as they are.

## Known limits of this first step (each a later step, with its own plan)
- **Saving a file** (Backup, the calendar file, the daily reminder) needs the browser's download or share, which Android's in-app browser does not have: in the app these say so until the next step adds Capacitor's file and share plugins. Back up from the website meanwhile.
- **Fingerprint or face unlock** (passkeys) is not offered in the app: Android's in-app browser has no passkeys. The PIN works. A native plugin replaces it later.
- **Email links** (password reset, sign-in code links) open the website, not the app. Signing in with the password works in the app.
- **Updates:** a new version means a new APK; the app does not update itself like the website.
- **Two apps:** a debug build (the Mac, or GitHub without the release key) is a separate app (`.debug`; named *Hisaab* too since the owner asked on 10 Dec, its version ends in `-debug`), so it never clashes with *Hisaab*, the signed release APK. Builds signed with different keys never update each other; removing an app erases what is only on the phone. A debug build is readable over USB debugging.
- **Not trimmed:** the APK carries the website's service worker file, its manifest and the guide's pictures (about 3 MB); the guide's install and update sections are about the website. The file-sharing paths (`file_paths.xml`) are Capacitor's broad default, narrowed when saving files lands.
- **The Play Store:** the release key also signs a Play Store bundle later; the listing and a Play Console account ($25 once) come when the owner wants them.

## Next steps, one at a time, after the owner tries it
1. Saving files: backup, calendar, spreadsheet copy (Filesystem + Share plugins).
2. Reading bank SMS by itself (asks for the SMS permission; only messages from banks; nothing leaves the phone).
3. Reminders that arrive while the app is closed (local notifications: card bills, due items, the check-in).
4. Fingerprint or face through Android (a biometric plugin), replacing passkeys in the app.
5. Release signing, the Play Store listing, email links opening the app.

## Checks
- `npm run check`, `npm test`, and tests that inside the Android app the service worker is not registered and saving a file answers `unavailable`.
- The APK builds and runs in the Android emulator (read-only, so the emulator keeps nothing): it opens offline, *Download backup* gives the message and records nothing, Back closes a dialog, App lock offers the PIN only and asks for it again after time away, no Content-Security-Policy errors. Not checked: signing in and syncing (the live account is not used for checks), a real phone.
