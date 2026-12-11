# Hisaab

A small installable web app (PWA) for logging payments in about five seconds and seeing the month against your
budgets. Release 1 was the quick log, month vs budget, cloud sync with sign-in, and an export to a spreadsheet (removed in
1.22: the backup file is the only file in and out). Release 2 adds shared groups (a family group, trip groups) with splits and settle-up, a due list
with a calendar file, and a net worth and goals snapshot. Release 3 adds receipt photos, the edit history of shared
expenses, a one-tap "add my share to my budget", an optional PIN lock, and a Method column for the spreadsheet's Log tab.
Release 4 gives the app its own categories and budgets, so importing the spreadsheet is optional. Release 5 adds email and
password sign-in, account creation and session controls (email and password only, so no email is needed). The home screen is a
dashboard of tiles, each opening its details on a page of its own, with a **+ Add expense** button always one tap away.
It works on iPhone and Android, and offline.

The whole product, its rules and what comes next are in one place: `docs/prd-hisaab.md`.

The repository holds code only. Your plan numbers, balances and payments never go in it; they live on your phone and
in your own Supabase database.

## What you set up once

You need a free Supabase account and a GitHub account. Names of menus may differ slightly from what is written here.

### 1. Supabase (the database and sign-in)

1. Create a new project. Note the project URL.
2. **SQL Editor:** paste and run `supabase/schema.sql`. Read it first; nothing in this repository applies it for you.
   Run it as the default `postgres` role (the SQL Editor does). It is safe to run again, and **if you already ran the
   Release 1, 2 or 3 version, run this one on top of it**: it adds what is new and keeps your data. It also creates the
   private Storage bucket `receipts` for photos (free plan: 1 GB of file storage, 50 MB largest upload; the bucket is
   limited to 1 MB JPEG files).
3. Paste and run `supabase/rls_tests.sql`. It must finish with no error and show a result table that says
   `ALL ACCESS TESTS PASSED` (the SQL Editor does not display the script's progress notices). It uses fake users,
   groups and rows inside a transaction that is rolled back, so nothing is kept. Run it again after every change to
   `schema.sql`. (Supabase's Storage refuses plain SQL deletes on its file tables, error 42501 "Use the Storage API instead".
   The test removes its fake files the way Storage itself does, by setting `storage.allow_delete_query` around that one
   delete. The app never deletes files through SQL: it uses the Storage API.)
4. **Authentication, how people sign in.** The app signs in with **email and password** (Settings, Create account). It sends
   no codes and needs no emails. Set this once:
   - **Authentication, Sign In / Providers, "Confirm email": switch it OFF** and Save. Why: Supabase's built-in email sender on
     the free plan only sends to the addresses of your own Supabase team members, at most 2 emails an hour (checked on
     Supabase's pages, 10 Nov 2026), so a confirmation link would never reach a family member. With it off, a new account can
     sign in at once with its password. The trade-off: anyone can create an account with any address, including one that is
     not theirs, while sign-ups are on (see step 5; they still see none of your data). If you leave it on, a new account must
     open an emailed link first and the app says so.
   - **Why there is no "email me a code".** While you use Supabase's built-in email, its email templates are locked (read-only,
     "Set up custom SMTP to edit templates", seen in the dashboard on 10 Nov 2026), and the default sign-in email holds a
     link, not a code. This app takes a password or a typed code, never a link, so it offers passwords only. If you ever add
     your own email service (Authentication, Emails, SMTP Settings; the free plan allows it) the templates unlock and a code
     could be offered again; nothing in the app needs it today.
   - **Authentication, URL Configuration, Site URL:** set it to your site's address, for example
     `https://imrajdeeps.github.io/money-log/`. Why: the "Forgot your password?" email holds a link that opens this address; while
     it is Supabase's default (`http://localhost:3000`) the link lands on a blank page.
5. **Sign-ups.** Turn **Allow new users to sign up** on **only while you are inviting someone**, and turn it off again
   once they have signed in once (people who already have an account keep working). Why it matters: the app's key is
   public by design, so while sign-ups are on a stranger can create an account on your project. Such an account can see
   none of your data and can store only a small, capped amount (see the security notes), but it is better left off.
   If you do not use groups at all, turn sign-ups off after your own first sign-in.
6. **Project settings, API:** copy the *Project URL* and the *publishable* (or *anon*) key. These two are public by
   design. **Never** copy the `service_role` or secret key into this project.

A signed-in phone stays signed in: it renews its sign-in by itself, so you rarely need an email or a password again.
Sign-ups and password sign-in attempts are rate limited by Supabase per IP address (30 sign-ups and 150 sign-ins per
5 minutes, checked 10 Nov 2026), which is plenty for a family.

### 2. GitHub (the website)

GitHub Pages on a free account needs a **public** repository, which is fine: it contains only code.

1. Create a repository, then push this folder to the `main` branch.
2. **Settings, Pages, Source:** choose *GitHub Actions*.
3. **Settings, Secrets and variables, Actions, Variables:** add `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` with the two
   public values from step 1.6.
4. Push to `main` (or run the workflow by hand). It runs the tests, builds, and publishes to
   `https://YOUR-NAME.github.io/REPO-NAME/`. If you add or change the two variables later, run the whole workflow again
   (not just its failed step): the values are baked into the build. A pull request into `main` runs the same tests and
   build but publishes nothing; only a push to `main` (or running the workflow by hand) deploys.

**Keep this origin clean.** All sites under `YOUR-NAME.github.io` share one browser origin, so another page there
could read this app's stored data and sign-in. Do not host other sites you do not fully control under the same
GitHub account, or give this app its own account, organisation, or custom domain.

### 3. On your phone

1. Open the address from step 2.4. iPhone: use Safari, tap Share, then Add to Home Screen. Android: use Chrome, menu,
   Install app.
2. **Settings:** *Create account* with your email and a password (at least 10 characters; a few words in a row work well), or
   sign in. If you once tried an email-code sign-in with the same address, delete that unfinished user first (Supabase,
   Authentication, Users, the three dots, Delete user) and then create the account here.
3. Start logging. The app has its own categories, budgets, due list, goals and net worth (see below); nothing is imported.

## Finding your way around

The app opens on **Overview**, a dashboard of tiles. Each tile shows one figure; tap it and its details open on a page of
its own. Every page has its own address, so a refresh, the back button and a bookmark all land on the same page:

| Page | Address |
|---|---|
| Overview | `/` |
| Month (a group tile such as Saving opens just that group's categories) | `/month`, `/month?g=Saving` |
| Plan, its net worth history, All payments | `/plan`, `/networth`, `/payments` |
| Add expense (or income), and Add opened on Received | `/add`, `/add?kind=in` |
| Cash flow | `/cashflow` |
| Groups, one group, and its settings | `/groups`, `/groups/<id>`, `/groups/<id>/settings` |
| Settings, and one part of it | `/settings`, `/settings/password` |

The top bar (wide screens) and the bottom bar (phones) switch between them. Add expense is a page too; it keeps what you
typed if you leave it half done, and puts the cursor in the amount when you open it (an iPhone may still need one tap in
the field before its keyboard comes up).

| Tile | Shows | Opens |
| --- | --- | --- |
| This month | What you spent this month (savings not counted) against the budget for Spending, EMI and Family, the change from last month by the same day, and the month's spending by day | **Month**: the groups, every category against its budget, other months, *Categories and budgets* |
| Spending, EMI, Family, Saving | Each group's total, its budget and what is left | Month |
| Net worth | The latest net worth you typed, how it moved since the update before, and when it was true | **Plan**, at *Net worth and goals* |
| Recent payments | The last 5 payments; tap one to edit or delete it | *See all*: the last 20 |
| Due soon | How many items are overdue or open, and the next two | Plan: the due list and the calendar file |
| Where it went | This month's biggest categories (savings not counted) and their share | Month |
| Groups | What you are owed or owe across your groups | **Groups** |

**+ Add expense** (the round button in the middle of the bottom bar on a phone, the button at the top right on a wider
screen) opens the payment form with the amount ready to type; saving closes it. The bottom bar on a phone has Groups first,
then Home, Month and Plan (Udhaar when Plan is turned off, All payments when Udhaar is off too); Settings is the gear at the top
right. On a wider screen all of them are links at the top, Groups first. Tiles without data say where the data comes from instead, and while you have logged fewer than five payments the
Overview hides the tiles that would only be empty.

**Settings** is a short list of headings (Cloud sync, Password and sessions, Appearance, and so on); tapping one opens
just that part on a page of its own (`/settings/password`), and the back arrow returns to the list. An older link such as
`/settings?s=password`, or a part that does not exist, still lands somewhere sensible. The pages are routed with
TanStack Router (files in `src/routes`; `src/routeTree.gen.ts` is generated from them by `npm run dev` or `npm run build`,
and is committed). GitHub Pages has no file for `/settings/password`, so the build also writes `404.html` as a copy of the
app, which Pages serves for such addresses; an unknown address goes to the Overview. A page two levels deep, such as
`/groups/<id>`, is not in the folder the app's files are in, so `index.html` starts with a tiny script that works out that
folder from the address (everything before the first page name) and the browser reads `./assets/...` from there; the
Content-Security-Policy allows exactly that one script, by its hash. This keeps working at `https://name.github.io/repo/`
and at a custom domain. (A hosting folder that is itself named like a page, for example `/plan/`, would confuse it.)

**All payments** (the Recent payments tile's *See all*) lists every payment on the phone, newest day first, with a search
(words in any order, matched against the category, note, method and amount; `4500` finds ₹4,500) and filters for month,
category and method. It shows the count and your total for what is listed. Only the rows near the screen are drawn
(TanStack Virtual), so thousands of payments scroll as smoothly as a few. A budget turns amber, with the words "nearly
used", from 80% of it, and red once it is over.

**Recurring payments** (Settings, Recurring payments): set rent, an SIP or a subscription once, with its day of the month
(31 means the last day in a shorter month). From that day the Overview shows a *Recurring* tile with **Log** (adds the
payment on its scheduled day; edit it afterwards if the amount differed) and **Skip** (nothing is logged this month).
Only the current month is offered: a month the app was not opened in is not added later. The list syncs to your other
phones as one more block, merged per item, and a month logged on one phone is never offered again on another. Its block
name is in `supabase/schema.sql`: run the whole file, never an older list of names by hand (a shorter list would refuse what newer versions store).

## Reminders on the Android phone, and three card fixes (version 2.5.6)
**Reminders while Hisaab is closed (Android app only; Android A3, `docs/prd-android.md`).** Settings, Notifications, *On this phone*, *Turn on reminders* (Android 13 on asks permission). In the app this replaces the calendar-file card; the website keeps it.
- **Four kinds, a switch each:**
  - the **daily nudge** at your time (21:30 unless changed), only on a day nothing was logged;
  - **card bills** and **due items**, 3 days before and on the day, at 10:00;
  - **repeats to log**, on their day, at 10:00.
- **Tapping** a reminder opens its page (Add expense, the card, Plan's due items, the repeats), behind the PIN.
- **No amounts by default:** Android shows a reminder's words on the lock screen, so with *Show amounts in reminders* off they carry none.
- **Set a week ahead** on the phone itself (no server), then one *Open Hisaab to keep reminders coming*. Worked out again whenever the app opens or the data changes, so a bill paid on another device stops being reminded once this phone syncs. They survive a restart.
- **Not exact:** Android may deliver one up to about an hour late. Hisaab asks for no exact-alarm permission.
- **Erase and signing out** turn reminders off.
- **New package:** `@capacitor/local-notifications` (Capacitor's own).
- **Checks:** `npm test`, an independent review (its findings fixed), and the Android emulator. Still to try on a real phone: a card bill reminder, and a tap with the PIN on.

**Card fixes** (left from the second 2.4 review):
- a debit card whose bank account was removed from net worth takes from the usual account;
- the bill of a card with no line in net worth counts as spending (*Why it moved* no longer lists it with no name);
- "debited … towards payment of … Credit Card" is read as a card bill, and cashback credited to a savings account is not taken for a card refund.

## Code health: SonarJS's findings fixed (version 2.5.5)
No new features; the app should look and work as in 2.5.4. SonarJS's recommended rules (`eslint-plugin-sonarjs`, run once from a scratch folder, nothing added to the repo) found 230 findings in `src`; all are fixed but one kept on purpose (the old copy fallback in `src/ui/files.ts`, marked `NOSONAR`).
- Nested ternaries became small helpers or lookups; React's deprecated `FormEvent` became `SubmitEvent`; regexes that could backtrack became small functions (`src/core/trimEnd.ts`, `looksLikeEmail`, the crash report's email hider) or patterns built from named word lists (the bank-message reader); `sort()` says its order (`src/core/textOrder.ts`); `!(x > 0)` guards are `!isPositive(x)` (`src/core/numberChecks.ts`).
- **One change you might notice:** a bank message such as "Avl Bal is: Rs 500" is now read as a balance, not as the amount paid.
- **Checks:** `npm run check`, `npm test` (755 pass), `tests/core/regexFree.test.ts` against the code each helper replaced, an independent review, and the guide's 232 screenshots taken on 2.5.4 and on this version: the only differences are the ones that also differ between two runs of 2.5.4 (a random invite code, the sign-in time, the order of two payments made at the same moment).

## Fixes: Erase forgets the account's settings, net worth counts from the right day (version 2.5.4)
- **Erase on this device** (and so *Switch account*, and the lock screen's erase) now also forgets what this phone kept for the account: which groups count your share, shares kept or left out, the net worth lines and notes, both UPI lists, what you last saw in each group, the dismissed week recap and the card used last. Theme, language and sounds stay. Counting a friend's share starts again from the day of the erase.
- **Net worth, "Up since":** the month's change is counted from the day its starting figure was recorded, so with Plan last opened on 28 November the card says *Up since 29 Nov* and the payments of 29 and 30 November count as saved or spent, not under *Everything else*. The Why page and Plan's link (*See why it moved*) name the same day.
- **Android, bank messages:** a test build that asked for SMS access was blocked by Google Play Protect on a real phone, so Hisaab will not read the SMS inbox (A2 dropped). Bank messages come in through *Share, Hisaab* and *Paste a payment message*. See `docs/prd-android.md`.
- **One PRD for the whole app:** `docs/prd-hisaab.md`.
- **Checks:** `npm run check`, `npm test`, new tests for both fixes, an independent review of each. Not clicked through in the app.

## Android app: saving files, Share into Hisaab, shortcuts (version 2.5.3)
The first Android-only step (A1 in `docs/prd-android.md`), with Hisaab's own small plugin (`HisaabNativePlugin.java`, the page's side in `src/data/nativeBridge.ts`): no new package and no new permission. The website is unchanged.
- **Saving files works in the app.** *Download backup* opens Android's *Save to* screen: pick the folder and tap *Save* (*Backup saved.*). The calendar files (Plan's and the daily reminder) open the share sheet (Calendar, Drive, WhatsApp); they count as sent only when an app is picked there. Closing either screen saves nothing and the backup reminder is not reset.
- **Share into Hisaab:** in Messages or a bank app, *Share*, *Hisaab*: the message opens *Add expense*, read as if pasted (at most 2,000 characters). A picture shared from the gallery becomes a receipt photo on *Add expense* (at most 20 MB, shrunk as any receipt photo); receipt photos need sign-in with sync on, and without it the app says the picture was not kept.
- **Long-press the icon:** *Add expense*, *Add income*, *This month*, in the app's language (they appear after the app has been opened once).
- **Behind the PIN:** a share or a shortcut waits until App lock is unlocked. Reopening the app from Recents, or the screen turning, does not hand a share over again.
- **Checks:** `npm run check`, `npm test`, and in the Android emulator: shared text and a picture shared from Photos, the three shortcuts, Save to (saved, and cancelled), the share sheet (an app picked, and closed), Restore's file chooser. Not checked: a receipt photo while signed in, a real phone.

## Rename a category you added (version 2.5.2)
*Rename* sits in the menu beside a category on *Month* and under its name in *Categories and budgets*, for your own categories only (built-in ones keep their names). It asks first, showing how many payments and repeats will move. Your payments outside groups, repeats, budget, cards' bill categories, goals and net worth accounts all take the new name; group expenses keep the old one, since the group sees them. If you pick a name you already have, the two merge (the budgets add up) and the app says this cannot be undone. A merge that would turn spending into a card bill or a transfer into an account is refused. No SQL, no new package. Plan: `docs/prd-rename-category.md`.

## The test APK is named Hisaab too (version 2.5.2)
The owner asked for *Hisaab* instead of *Hisaab test*. A debug build keeps its own app id (`.debug`) and a `-debug` version, so it still installs beside the signed app and never replaces it. The website is unchanged. The plan for Android-only features (A1 to A5) is in `docs/prd-android.md`.

## Backroom, the admin dashboard: phase 1 SQL (no app change)
A separate private site (its own repository, its own address) shows how many use Hisaab, as counts only. This repository holds only its SQL, because access must not depend on secrecy: the section *Backroom, phase 1* at the end of `supabase/schema.sql`, tested by its section in `supabase/rls_tests.sql`.
- **What it can read:** accounts, new ones per week, how many have saved at least one payment (one count, never per person), roughly how many were seen lately, and the space used. No payment, amount, note, group, receipt, card, email or row per account, through any of its functions.
- **Who can read it:** only the one account in `super_admins`, signed in with its password **and** its authenticator code (level 2 in the token and in its session row), in a session younger than 2 hours, raised with the one authenticator it was given access with. Every other caller, signed in or not, gets the same refusal.
- **Seeding** is by hand, in this order, and is written at the top of that section: Add user in the dashboard, add the authenticator, check there is exactly one, then one `insert` into `super_admins`. Nothing in the app or the site can grant it.
- **Nothing changes in the app.** Run the whole `schema.sql` and then `rls_tests.sql` (it must end with `ALL ACCESS TESTS PASSED`; it takes the admin row out inside its transaction and the rollback puts it back).

## Hisaab as an Android app (version 2.5.1)
The same app as an APK, from this repository (`android/`, Capacitor 8.6.3). Plan and next steps: `docs/prd-android.md`. The website is unchanged.

- **Building the APK** (Java 21 and the Android SDK; `JAVA_HOME` if Java is not Homebrew's `openjdk@21`): `npm run android:apk` builds the web app, copies it into `android/` (`npm run android:sync` does only that) and makes `android/app/build/outputs/apk/debug/app-debug.apk`. Copy it to the phone and open it (Android asks once to allow installing from that app). Android shows the app's own version (2.5.1 is version code 20501, from `package.json`).
- **Two apps, never mixed.** `npm run android:apk` on the Mac and GitHub's test APK are debug builds: a separate app (`io.github.imrajdeeps.hisaab.debug`, named *Hisaab* too; Android's app info shows `-debug` after its version), signed with a debug key and readable over USB debugging. It installs beside the signed app and never replaces it; with both on the phone there are two *Hisaab* icons. The signed release APK from GitHub (below) is the one for your real payments. Two builds signed with different keys can never update each other, and removing an app to install another erases what is only on the phone, so keep it synced (or a backup from the website).
- **Built by GitHub** (`.github/workflows/android.yml`): each push to `main`, and *Run workflow* by hand under Actions, *Android APK* (the button is there once the file is on `main`), builds the APK and keeps it on the run's page under **Artifacts** for 30 days: a zip with `hisaab-<version>.apk`, or `hisaab-<version>-test.apk` without the release key. Keep the APK you install. A pull request that touches the Android app only checks that both builds compile.
- **The release key, once, so GitHub's APKs update each other.** Without it the run makes a test APK, which never updates another build (the run's summary says so). Make the key on your Mac: it asks for a password (one password for the file and the key) and a name. Then copy `hisaab-release.jks` off the Mac, with its password, into your password manager or another safe place outside the repository: without both, no APK can update Hisaab again and the app would have to be removed and set up anew. Then give GitHub the three secrets (the personal GitHub account; `gh secret set` without `--body` asks for the value, so the password stays out of the shell history):
  ```bash
  /opt/homebrew/opt/openjdk@21/bin/keytool -genkeypair -keystore ~/hisaab-release.jks -alias hisaab -keyalg RSA -keysize 4096 -validity 10000
  base64 -i ~/hisaab-release.jks | gh secret set ANDROID_KEYSTORE_BASE64 -R imrajdeeps/money-log
  gh secret set ANDROID_KEYSTORE_PASSWORD -R imrajdeeps/money-log
  gh secret set ANDROID_KEY_ALIAS -R imrajdeeps/money-log --body hisaab
  ```
  Then run *Android APK* once by hand and check that its summary says *Signed with the release key*.
- **Inside the app** it runs offline from its own files, with no service worker, and syncs with the same Supabase project (`data/native.ts`). Links that leave the phone (group and Circle invitations, the password reset email, the reminder) point at the website (`VITE_SITE_URL`, default the owner's site), never at the app's own address. Android's Back closes an open dialog, then goes back a page, then leaves the app. Nothing of the app goes to Google's cloud backup or to a new phone through Android (`allowBackup="false"` and `data_extraction_rules.xml`): the payments and the sign-in stay on the phone, as in the browser.
- **Not in the app yet:** fingerprint or face is not offered (no passkeys in Android's in-app browser), the PIN works; email links open the website. Each is a later step in the plan. Saving files came in 2.5.3 (above).
- **Checks:** `npm run check`, `npm test`, the APK in the Android emulator (opens, works offline, Back closes a dialog, App lock offers the PIN only and asks for it after time away).

## Udhaar on the Overview and in the Circle, Plan in tabs, fingerprint or face (version 2.5.0)
No SQL, no new package. From the owner's screenshots of 10 Dec.

- **The Overview's Udhaar tile counts what you share with your Circle** (`withShared` in `core/sharedUdhaar.ts`); it showed the empty invitation when only shared entries were open. It says how many people, and how many wait for an answer.
- **Your Circle: Show udhaar amounts,** off to start with and kept on this device (`circleAmounts` in `data/phonePrefs.ts`). On, each person shows what they owe you (green) or you owe them (red), from the shared udhaar still open, with what was lent and borrowed (`amountsByPerson`).
- **Groups, With people, outside groups:** the name first, the amount and who owes under it, so nothing wraps.
- **Plan in tabs: Net worth, Goals, Due.** The tab used last opens next time (this device); a tile or a notice opens its tab. Settings, Features has a switch for each; goals and the due list are on unless turned off, kept as `no-goals` / `no-due` in the feature list, so accounts set up before 2.5 and older devices keep both. A tab that is off takes its Overview tile and its notices with it.
- **The lock opens with the phone's fingerprint or face** (Settings, App lock, under the PIN; only on a phone that has it). Turning it on asks for the PIN, then the phone once. It uses one passkey made on the phone (WebAuthn, platform authenticator, user verification required): nothing is sent anywhere, and there is no server to check its signature, so the phone's answer is trusted. Whatever unlocks the phone opens Hisaab too (any fingerprint enrolled on it, its face unlock or its screen lock), and the setting says so. As with the PIN it hides the app, it does not encrypt it (`data/biometric.ts`). A new PIN keeps it; turning the PIN off removes it.
- **The delete key on the lock screen** has rounded corners and its ✕ in the middle.
- **Checks:** `npm run check`, `npm test`, the built app in a browser.

## A category that is not a card's bill (version 2.4.2)
No SQL, no new package. Found by the owner: a dinner could not be saved on the credit card (*A card bill cannot be paid from a credit card*), because *Eating out* had been ticked on the card's line in net worth (*Payments in these categories pay it off*), and 2.4.0 copied every ticked category into the card as a bill category. Every *Eating out* paid by UPI or cash then counted as paying the card: not spending, and it lowered what the card owed.

- **The card's page lists *Its bill is logged as*:** *Credit card bill* always; any other has **Not a bill**, which says what changes (how many payments count as spending again, and each card's new figure, worked out as the app does: `withoutBillCategory` in `core/cardView.ts`) and takes it off every card that has it (`removeBillCategory` in `core/cards.ts`), and off their lines in net worth so an older device cannot copy it back (unless another account also lists it). Nothing about the payments is stored, so the months, budgets, cash flow and the cards' balances follow at once, from each card's set-up on.
- **A category is one card's bill only:** a second card does not take one another card has.
- **No silent copying:** linking a card to its line in net worth asks which categories pay the card (the line's and the card's own); only those it has and those that name the card (*HDFC bill* for an HDFC card, `namesCard`) are ticked to start with, the choice replaces the card's list, and only names of the card come along when a line is found for a card by itself.
- **The error says which card and how:** *Eating out counts as paying the Blue card bill … tap Not a bill beside Eating out*, and the form says so under the bill line too.
- **Checks:** `npm run check`, `npm test` (the owner's case, two cards with one category, the form's choice, the question against what happens, the names, the message; each rule broken on purpose and caught), an independent review (its findings fixed), the built app in a browser on the mock server.

## Accounts: below zero, a start date, pages of their own (version 2.4.1)
No SQL, no new package. The first part of a larger plan for accounts and investments (*Into* on each payment, *Invested*, selling come later).

- **An account below zero is no longer set to ₹0.** Until now any *Change* (or a debit card moved to another bank) confirmed every account at today's figure, and one below zero became ₹0: money that did not exist. Now it keeps its own day (the other accounts are still confirmed first), and a change that would alter its figure is refused with what to do: confirm what it holds today (`changeBlockedBy` in `core/accounts.ts`). The same for a card paid more than was owed outside Settings. Its own figure can still be put right in its own form. Removing an account confirms the others first, as *Keep it by hand* does. A real overdraft is entered under *What you owe*. **A device still on 2.4.0 sets such an account to ₹0 as before:** update every device.
- **Count a cash or bank account from a day:** *Counting from* on its page, **Today · My first payment · Pick a date**, and what it held at the start of that day (it must be typed, also 0). The preview is what the app works out; below zero is not saved. Past payments are counted with the account's settings of now, so it cannot go back before the last day what moves the accounts changed (`sc`, written by every change from this version on; earlier changes are not known). A later *Change* keeps the figure but starts the list again from that day. Not for market values or deposits. *Why it moved* shows it as *Start date changed*, kept in the account's settings (`fx`; a 2.4.0 device drops that label, never the figure).
- **An account, the set-up, the check-in and *Why it moved* open as pages of their own** (they opened above the list, out of sight).
- **The questions that fit the account:** ways of paying and money received for cash and bank (and cards); for an investment only when one is already ticked, said to be unusual. Moving UPI, another way of paying or money received away from another account asks first. A category on two accounts says which one gets the payments.
- **Ready for 2.5:** a mark in the feature list that 2.5 will set makes net worth read only on this version (no change, no check-in, no history edit, no line for a new card, no point in the history), so an older device cannot write over the newer figures. The feature list is one item whose latest change wins, so a device that changes a part before it has received the mark can drop it: 2.5 sets it again.
- **Checks:** `npm run check`, `npm test` (the rules in `core/accounts.ts` each proven by breaking them: sixteen changes, all caught; the refusals in `data/context.tsx` have no test of their own), an independent review (its findings fixed), the built app in a browser.

## The guide (SOP) in the app (version 2.4.0)
No SQL, no new package. *Settings, About, Guide (SOP)* opens `public/sop.html`: a procedure for every part of the app, and for whoever runs it. It is plain HTML with its own style and a small search (`public/sop.css`, `public/sop.js`), cached with the app, so its words open offline, without signing in, in the app's light or dark. Its address is the app's address and `sop.html`, so it can be sent to anyone.

- **A picture for each step in the app** (228, 3.4 MB in `public/sop/`), with a ring around what to tap; *Hide pictures* leaves the words. They are not downloaded with the app: they load while the guide is open, so they need a connection. Steps outside the app (a phone's browser, the bank, Supabase, GitHub, the code) have none.
- **Taking them again** when a screen changes: `npm run sop:build`, then `npm run sop:shots` (about seven minutes; `npm run sop:shots -- cards` for one part). It opens an installed Chrome without its window and with a profile of its own, on the stand-in server, with made-up people and amounts (`tests/support/sop/`), and puts each picture under its step. No package is added. A step it cannot follow is listed: the guide or the app has changed.
- **English only:** Hindi and Hinglish say so on the link.
- **Kept true by a test** (`tests/app/sop.test.ts`): its words in bold must be texts of the app, its links must lead somewhere, every part of Settings must be in it, and it loads nothing from elsewhere. The steps themselves are checked only by taking the pictures again.

## Cards and the card bill (version 2.4.0)
Needs the *Version 2.4* SQL at the end of `supabase/schema.sql` (one private table, and one more block name), run once before this version is put online. No new package. The plan and its decisions: `docs/prd-2.4.md`.

- **Settings, Cards:** each card's name, credit or debit; a credit card's statement and due day, what is owed today and how much of it is the last bill. No card number. With no card set up nothing changes.
- **Paying:** *UPI, Credit card, Debit card, Cash, Other*, then which card. In a group the others see only *Card*: which one is kept privately beside the payment (`card_links`, only yours to read), never on it.
- **A card's page:** each bill to pay and its due day, what is on the next one, *Pay the bill*, *Somebody else paid it*, *The bank says something else* (the printed total against what the app had that day).
- **A bill is money moved, not spending,** up to what is owed on the card; what is above it counts as spending until you say you paid ahead. One rule for Month, budgets, cash flow, Insights, safe to spend, the totals and net worth (`core/cardView.ts`). Only from a card's set-up on: past months stay as they are.
- **The bill** is worked out from one ledger per card, walked in order and never re-based (`core/cardLedger.ts`): every device gets the same.
- **Shared expenses you paid that a friend added** leave your bank until you say how you paid (*I paid with*); a shared repeat has *I pay with* from the first month not logged.
- **Net worth:** a credit card's figure is its ledger; a debit card takes from its bank. *Due soon* and the bell show bills from 3 days before.
- **Messages:** *payment received on your credit card* fills in a bill payment; a refund to a card goes back on it.
- **Update every device of yours first:** a device on 2.3 puts every card payment on one card and shows other figures.
- **Sync:** cards are a step of their own after everything else, so neither can hold up the other.
- **Checks:** `npm run check`, `npm test` (the plan's table line by line, 3,000 random cases, sync, forms, messages, notices), the access tests on a local Postgres (and that they notice each rule broken one by one), the built app in a browser on the local mock server.

## What the Month page leaves out (version 2.3.9)
No SQL, no new package. An expense a friend added counts in your Month only while its group's *In my month* is on, from the day it counts from, and that is each device's own choice. When it was off, or started later, nothing said so: a logged rent was simply missing.

- **Month says what it leaves out:** which expense (and how many more), in which group, your share, and why. For this month or a later one it asks: *Count it from 1 Dec* (the 1st of this month) or *Leave it out*, both with Undo. Once left out (for every month, while the group stays as it is), for a month that is over, and for a family or a trip that is off as it starts, it is one line, with *Change* to the group's settings.
- **What is left out is exactly what is not counted:** one rule decides both. A share added by hand counts, so it is not in it.
- **It can only add:** *Count it* counts everything in that group from the 1st of this month, on this device. It never takes out what was counted before, and an earlier month never changes. When it brings in more than the note names, the note says so.
- **Already logged by yourself?** When a payment of your own with the same category and figure is in the same month, or within a week, as something *Count it* would bring in, the note names both, and *Leave it out* is the button it offers first. A different category or figure is not noticed.
- With Month narrowed to one group of categories, only what belongs there is said.
- **Not covered:** the Overview does not say it (its total is the same as Month's); the switch is still each device's own, so each device is asked. Making it follow the account was tried and left out: one device's answer would have taken past months out of another's.
- **Checks:** `npm run check`, `npm test` (new tests for what is left out, when it asks, the look-alike and the words).

## A shared expense that repeats, for a later month (version 2.3.8)
**Needs one SQL function run again on the live project** (`add_group_repeat` in `supabase/schema.sql`; the whole file is safe to run again, then `supabase/rls_tests.sql`). Run it before the app is updated: until then the server refuses the later month, and the app saves the expense and says it could not be set to repeat. No new package.

A shared expense took a later day since 2.3.1, but with *Repeat every month* ticked only a day of this month: on the 30th every later day was refused.

- **Any day up to a year from today.** The expense counts as any expense for a later day, and the repeat starts with it: its month is done, and the months before it ask for nothing.
- **The card** says *Starts 5 Jan* until then, with what was added and the next date. *Change* is for the months after the first; there is nothing to skip before it. Deleted before it starts, its month stays done and the card says only the next date. *Stop repeating* leaves the first expense where it is, and says so.
- **Its date changed before it starts:** moved later, the repeat starts then, and nothing is asked before it (unless it was set up in the last hours of the month before, when a month between is still asked). Moved to an earlier month it still counts for its own month, so the months before that are not asked: Edit says so, and how to start sooner.
- **Devices before 2.3.8** say *December is done* on such a card until it starts. The server refuses to log or skip the months before it. Not covered, as in 2.3.4: a first expense moved to a later month, on a device before 2.3.8 or one that has not yet pulled the move, is offered in the months between and can be logged there.
- **Checks:** `npm run check`, `npm test` (new tests for the card, the words, the form and the server's answers), `supabase/rls_tests.sql`.

## Money received for a later day (version 2.3.7)
No SQL, no new package. *Received* (and *Edit*) takes a day up to a year from today, like an expense (2.3.1 had left it out).

- **Counts** in its month's cash flow at once, and in the accounts and *Why it moved* from its day. It never counts as spending.
- **The cash flow says what is not here yet:** how much of this month's in and out is upcoming, and what is recorded to come in in later months; the Overview's tile says how much is not received yet. A later month's own cash flow shows from its 1st.
- **The check-in, and *Confirm today's balance*, name what is dated today but was recorded before** (a salary, an expense, a payment): it is counted already, so if it has not happened yet, check in after it has. A figure confirmed that day is taken to include it. A salary that landed before its date, in a balance confirmed by then, is counted again on its date unless its date is changed.
- A day in the future read from a pasted bank message is still taken as today. Devices before 2.3.7 show such an entry and count it the same, and refuse to edit it until its day.
- **Checks:** `npm run check`, `npm test` (new tests for the date, the cash flow, the words and the accounts).

## Settling up for a later day, and the Month page's month (version 2.3.6)
No SQL, no new package.

- **Record a payment** takes a day up to a year from today, whichever of you pays. Like an expense for a later day (2.3.1) it counts in the group's balances at once, as the server and older versions count it too, and in net worth (the bank and the group line) from its day. The form says so, the group's history marks it *Upcoming*, and the others see "recorded ₹500 from A to B for 5 Dec" instead of "paid". If it does not happen, the one who recorded it removes it (the others see only the balance change back).
- **Not covered:** leaving the group before that day. The balance is settled, so the server allows it, but a device then forgets the group: the payment never lowers the bank, and nobody can remove it any more. Remove it first, or leave after its day.
- **The Month page** keeps the month in its address (`?m=2026-12`), so a refresh stays on it. This month has none, and the *Month* tab always opens this month.
- **Checks:** `npm run check`, `npm test` (new tests for net worth, the activity line and the address).

## A share added by hand that no longer matches (version 2.3.5)
No SQL, no new package. *Add my share to my budget* makes a payment of your own. It stays as it was when the friend changes the expense afterwards, and while it exists the expense is not counted by itself: a rent moved to December left December empty and November with it.

- **The app says so**, on the expense and on the Month page (the month the payment is in, and the month the expense is in now): the expense is in another month, your share is another figure, or the expense was deleted (Month only, it cannot be opened) or no longer has you in it. Another day of the same month changes no total and is not asked about, nor is a day or figure you chose yourself when adding your share, until the friend changes the expense.
- **Update my share** sets the figure, and the day when the month differs; **Remove my share**, which asks first, when it is gone. All three choices have Undo (except a removal with photos, whose files go for good). **Leave it as it is** is remembered on this device, until the payment or the expense changes again.
- **Nothing changes by itself:** it is your own payment.
- **Not covered:** a share added from a copy of the expense that had not yet pulled the friend's change, or with a friend's clock far behind, is not asked about until the expense changes again.
- **Checks:** `npm run check`, `npm test` (new tests for what matches, the words, the fix and what is left).

## A repeat's month follows its date (version 2.3.4)
No SQL, no new package. A month logged from a group repeat is stamped on the expense (`repeat_month`, which the server never changes), and the card read only that stamp: an expense whose date was corrected to the 1st of next month left this month *logged* and next month asked again, so it could be counted twice.

- **An expense counts** for the month it was logged for, or for the later month its date was moved to. Paid early (logged for December, dated 30 November) it keeps its month. A payment made late and dated in the next month counts for that month too (its date cannot tell the two apart): Edit says so, and leaving its date in its own month avoids it.
- **The card** says *Moved to 1 Dec* for the month it left, *December logged* for the one it went to (not asked again), and the next date after it. *Skip* and *Change* leave such a month out. Deleting the expense, or moving its date back, asks again (unless that month was skipped).
- **Edit** says which month the new date counts for, and warns when that month has one already. The card says so when two expenses count for a month.
- **Not covered:** the server checks only the months it marked itself, so a device before 2.3.4, or one that has not yet pulled the moved date, still offers the month and can log it; the card then shows two. *Skip* on such a device avoids it.
- **Checks:** `npm run check`, `npm test` (new tests for the month an expense counts for, the card, Skip, Change and the notes).

## The check-in note, corrections and a long history (version 2.3.3)
No SQL, no new package. Fixes to 2.3.0 to 2.3.2. An account's settings gain the day its figure was last really given (`ck`); a device on an older version keeps working; where it saves the settings without that day, the day the account was confirmed counts.

- **The check-in note on the bell** goes once everything it asks is answered. With an EMI loan left at its estimate it never did. *Change* on an account page no longer hides it: it confirms every account at today's worked-out figure, but nobody was asked (*Keep it by hand instead* does not hide it either).
- **Correct or rename it** (an account's own form) shows the figure confirmed on its day and puts a typo right as of that day: payments since then still count, and the difference is not counted as a move of the market. *Confirm today's balance* stays a check-in.
- **The history makes room before it is full** (400 updates): from 360 on, the oldest worked-out points go, down to 320. Never a figure typed or checked in, never the last one of a month, none of this month or the last. Used every day with a monthly check-in it lasts into the 2040s.
- **The history page:** a worked-out point is never asked about as a typo (one made by a check-in or typed still is, also on salary day), one changed by hand becomes a typed figure, and Undo of a delete no longer leaves a worked-out point beside another of the same day.
- **Checks:** `npm run check`, `npm test` (new tests for each, and each fix checked by breaking it on purpose).

## Market figures on net worth (version 2.3.2)
No SQL, no new package. Fixes to 2.3.0.

- **"Markets: check in to know"** shows again for a market account in the month it was set up, until its first check-in.
- **Change on an account page** confirms every account at today's figure. It no longer carries an old "expected" figure along: a market move of an earlier month, or the difference from a value typed long ago, showed as this month's markets. A check-in of this month keeps its move, unless the account stops being a market value in between. Net worth itself was not affected; only the split in *Why it moved* was. What an earlier *Change* left behind goes away by itself next month.
- **The history keeps each month's last figure.** The weekly point of the worked-out figure moved forward every time it was used, so a month lost the figure it starts from ("Up since 1 Dec") and earlier points were overwritten. It now moves only within a week of the month, so a month keeps the figure of the last day Plan was opened in it. Points already overwritten cannot be brought back, and a device still on 2.3.1 or older can overwrite one until it is updated.
- **The shares in *Why it moved*** add up to 100%.
- Examples in the docs and tests are made up.
- **Checks:** `npm run check`, `npm test` (new tests for the hint, *Change*, an item set up from its page, the history used every day, and the shares).

## An expense for a later day (version 2.3.1)
No SQL, no new package. Add, Edit and *Add my share to my budget* take a day up to a year from today for an expense; money received still cannot be dated ahead (it has not come in yet). The database never limited the day, so devices on an older version show these payments too; until updated they refuse to edit one while its day is still ahead, cannot open a later month on the Month page, and count it in goals, Insights and the group line of net worth at once.

- **Counts at once:** its month's budget, safe to spend, the cash flow, and (shared) what the group owes. Add says so under the date, the Overview says how much of the month is upcoming (its likely month end is never below what is recorded), lists of payments and the group's history mark it *Upcoming*, and the Month page opens a later month once it has one. With newest day first, the Overview's recent payments keep two rows for upcoming ones (the nearest), more when little has been paid.
- **Counts from its day:** goals, the accounts and the group line of net worth (no money has moved yet). That includes a repeat logged before its day, which is dated on its day as before. Insights looks only up to today, so this month is compared with the same days of the last; only its likely month end takes what is recorded for later days into account.
- **Repeat every month:** a private one can start in a later month (Recurring payments says from when). A shared one started this month only, until 2.3.8.
- **Checks:** `npm run check`, `npm test` (new tests for the latest day, the form, repeats, months, goals and the group line).

## Net worth worked out from your accounts (version 2.3.0)
No SQL, no new package: everything lives in the synced goals block, like net worth before. Needs 2.2.1 on every device first (it keeps the new account settings when it saves an item). From `docs/prd-2.3.md` and the proposal on the Claude Design canvas (row *Net worth, worked out*); still off by default (Settings, Features, Net worth).

- **Set up once** (Plan, *Set up accounts*, about two minutes): where money received lands, what each way of paying takes money from (UPI, card, cash; the app has one *Card*, so it goes to the bank for a debit card or to the credit card), the category the card bill is logged under, where each Saving category goes, how each investment grows (interest at a rate for FD, RD or PPF; a market value for mutual funds or stocks), and what each account holds today, typed once. Items not set up stay as typed.
- **Worked out, never typed.** An account's figure is the one confirmed on its day plus the payments logged after it, plus interest. Money received raises the salary account; a payment lowers the account its way of paying comes from (a card: what you owe goes up); a payment in a category mapped to an account moves money into it (savings, the card bill), which changes nothing. A shared expense you paid lowers the bank by all of it and the group line gives back the others' shares, so net worth moves by your share. Group balances and Udhaar always count. Loans keep their EMI estimate.
- **The account page:** now, estimated; confirmed on; in and out; each payment since, with *moved to Mutual funds* and the like; *What moves this account* (Change); *Confirm today's balance*.
- **The monthly check-in** (a note on the bell on the day picked, the 1st by default, kept with the Features item): only market values, a yes or no on each bank (a *no* shows what went out unlogged, with *Add it to Other* or *Leave it out*), and the items kept by hand. Everything else is worked out for you and keeps counting from its own day.
- **Why it moved** (Plan): this month's change as what you saved, markets, interest and everything else; *Moved, not changed*; and how much of what came in you kept. The history keeps every typed figure, and the worked-out figure is recorded when it changes (at most one such point a week).
- **Checks:** `npm run check`, `npm test` (new tests for the accounts, interest, the check-in, the set-up, why it moved and the check-in day), and the built app in the browser on the local mock server: set-up, the account page, a check-in with a gap added to Other, and the month's why.

## Keeping what a newer version writes on net worth items (version 2.2.1)
No SQL, no new package, no what's-new card. Version 2.3 keeps each account's settings on its net worth item (which payments move it, its interest rate) in one extra field. A device on 2.2.0 would drop that field when it saves an item; 2.2.1 carries it unchanged (a small plain object, at most 2,000 characters of JSON) and counts a change in it as a change when two devices' copies are merged. Checks: `npm run check`, `npm test` (a new test for the field through cleaning, a change, a check-in and a merge).

## Repeats in a group (version 2.2.0)
**Needs the SQL in `supabase/schema.sql` run once** (the whole file is safe to run again; the new part is the section *Version 2.2: Repeats in a group* at the end), then `supabase/rls_tests.sql` (it must end with `ALL ACCESS TESTS PASSED`). Without the SQL nothing breaks: the group page shows no repeats, and setting one up saves the expense and says it could not be set to repeat. From `docs/prd-2.2.md` and the design on the Claude Design canvas (row *Repeats in a group*).

- **Rent you share.** In Add a shared expense, *Repeat every month* now works with a split. Saving adds this month's expense and sets it up for the months after, with the same payer, the same split and the expense's day (a short month uses its last day). It is set up on the server together with that first expense; offline, the expense is still saved and the toast says it could not be set to repeat.
- **Every month**, on the group page (above Balances; the left column on a wide screen): each repeat with its tag (*Due today*, *Due since 1 Dec*, *December logged*, *December skipped*, *Next on 20 Dec*), "On the 1st · you pay · You ₹10,000, Aarav ₹8,000", the amount and ⋯. When it is due, the people in it get **Log December** and **Skip this month**. Logging adds the group expense on the server and marks the month done in one step, so the month counts once whoever taps first; a second tap anywhere is refused and the page catches up. Only this month is offered, as with private repeats.
- **The ⋯ sheet**: *Change the amount, day or split* (from the next month that is not done: changing the amount scales the shares, and each share can be typed), *Skip* the next month that is not done, and *Stop repeating* (asks first; every month already logged stays). The others in the group get a note in *since you last opened* ("Aarav skipped Rent for December"), and a logged month shows in the history as "Every month · logged by Aarav · you paid ₹18,000".
- **Who can act.** The people in it (the payer and everyone with a share) log, skip, change and stop it; the rest of the group sees it. A closed trip refuses a log; when someone in it has left the group, logging is refused until the split is changed. A logged month is an ordinary expense of whoever logged it: they can change it (paid a different amount this month) or delete it.
- **Shared-goal invitations while Plan is off** show on the bell, with *Turn on Plan and open*.
- **SQL:** table `group_repeats` (members read it; nobody writes it directly), `entries.repeat_id` and `repeat_month` (set only by the functions, never changed, once per repeat and month), and `add_group_repeat`, `log_group_repeat`, `skip_group_repeat`, `edit_group_repeat`, `stop_group_repeat` for signed-in users. A month is "this month" when it is this month somewhere on earth (UTC−12 to UTC+14), so every phone's time zone works.
- **Checks:** `npm run check`, `npm test` (new tests for the repeat logic, the notes and the expense link), the access tests on a scratch Postgres (fresh and as an upgrade from 2.1), an independent review of the SQL and of the code, and the built app in the browser with test accounts on the local mock server.

## Groups first, parts you turn on, net worth history (version 2.1.0)
**Needs the SQL in `supabase/schema.sql` run once** (the whole file is safe to run again; the new part is the section *Version 2.1: Simplify repayments* at the end), then `supabase/rls_tests.sql` (it must end with `ALL ACCESS TESTS PASSED`). Without the SQL everything else works: every group simplifies, as before, and turning Simplify repayments off says the server refused. From `docs/prd-2.1.md` and the design on the Claude Design canvas.

- **Groups first.** Groups is the first tab on a phone and the first link on a wide screen. The app still opens on the Overview.
- **Features** (Settings, Features). Plan (goals, the due list, the calendar file) and Net worth start **off**; Udhaar and Insights and cash flow start on. Net worth lives inside Plan, so it shows only while Plan is on. A part that is off is only hidden: its pages, Overview tiles, notes on the bell, tour steps and what's-new cards. Nothing is deleted, everything keeps syncing, and turning it on brings it back as it was. With Plan off its tab goes to Udhaar. The choice is one item in the account's goals block, so it follows the account to every device (no SQL). A name a later version adds is kept as it is, so an older device that saves the item does not switch it off.
- **A short tour, and only this month's news.** Seven cards: Welcome, Groups, Add, Overview, Month, Plan (only when Plan is on) and Done. *What is new* shows the cards of releases made this calendar month, the newest three, each with its release day, and leaves out cards about a part that is off. Settings, About says *Nothing new this month* when that is so.
- **Logo C.** Two ledger lines and a tick, lime on deep green, with the line *Hisaab barabar*: the header, the start screen, the lock screen, the home-screen icons and the favicon.
- **Net worth history** (Plan, Net worth, *See every update · change or delete one*; `/networth`). A chart over 6 months, 1 year or all of it, with the highest and lowest figure; every update newest first, with how it moved and whether it was a check-in or typed in. Change or delete any update (a sheet on a phone, Edit and Delete on a wide screen), with Undo. An update far from the ones around it, such as a ₹0 typed by mistake, says *Looks wrong?* with *Delete it* / *It is right* (the answer is kept on this device). Typing ₹0, or a figure under half or over double the last one, is asked about once before it is saved, when typing a new figure and when changing one. Deleting an update removes only that point; what you own and owe is untouched. Edits, deletes and Undo are stamped later than what they replace, so a device whose clock is behind still wins.
- **In my month: Counted from.** Turning a group's *In my month* on asks from which day your share counts: *Start of this month* (the default), *Today*, or *Another day*. It stays on this device, as before.
- **Simplify repayments**, a setting of each group (Group settings). On, the default and how every group worked before: the fewest payments that settle everyone, and your payment can say *Why this amount?*. Off: each person pays back exactly whom they owe, two people's debts to each other cancel out (and money that only goes round in a loop cancels out too), and each payment says what it is for: *Wi-Fi, Gas and Water ₹1,132, less Electricity ₹400*. Either way everyone pays the same in total. Only admins change it (members see who can); the group page shows *Simplified* or *Not simplified* with *Change*, and the group gets a note when an admin changes it. SQL: `groups.simplify` (default true), `simplify_by`, `simplify_at` and `set_group_simplify()`, admins only.
- **Not in 2.1:** a payment that repeats in a group (rent split ₹10,000 / ₹8,000), and shared-goal invitations while Plan is off. Both came in 2.2.
- **Checks:** `npm run check`, `npm test` (new tests for Features, the tour, the history, Counted from and the repayments), the access tests on a scratch Postgres 18, an independent review (its findings are fixed), and the built app in the browser at phone and desktop width, light and dark, with three test accounts on the local mock server (the simplified and pair-by-pair lists, Why this amount, the member's view and the group note).

## Fixes from the owner's screenshots (version 2.0.1)
No SQL, no new package. From the owner's list of 2026-11-27.

- **"This device", not "this phone".** Hisaab runs on phones, tablets and laptops, so every text about where data is kept says *this device* (and *other devices*); Hindi says इस डिवाइस, Hinglish *is device*. The theme's *Match my phone* is now *Match my device*. Texts about a real phone stay as they were (install steps, the phone's calendar, silent mode, the phone's own lock).
- **No holes on a wide screen.** The Overview's tiles are packed by `src/core/bento.ts`: tiles are placed the way the browser places them, a gap is filled by the next tile that fits, and the spare columns of a row are shared among its tiles, so every row ends at the right edge (a 3-wide Spending tile beside *This month* used to leave one column empty). The Month page puts its groups in two columns cut where their heights come closest (`src/core/columns.ts`), so a long Spending list no longer leaves an empty block beside EMI. The page keeps the design's order and a wide screen moves the tiles with CSS order, so phones are unchanged; each tile keeps its own key, so a tile coming or going does not redraw the others.
- **Insights in the first month.** With no earlier month to compare with, the Overview's Insights tile now shows what was spent so far, the likely month end at this pace and the biggest category, instead of only "Insights fill in once you have logged a month or two of payments" (that note stays for a month with nothing spent yet).
- **Checks:** `npm run check`, `npm test` (497; new tests for the packing and the columns), and the built app in the browser at 1280 px and at phone width.

## Hisaab 2.0: the new design, the new name, udhaar with your Circle (version 2.0.0)
**Needs the SQL in `supabase/schema.sql` run once** (the whole file is safe to run again; the new part is the section *shared udhaar (version 2.0)* at the end), then `supabase/rls_tests.sql` (it must end with `ALL ACCESS TESTS PASSED`; section 14 covers shared udhaar). Without the SQL everything else works and Udhaar keeps every entry private. From `docs/prd-2.0.md` and the design on the Claude Design canvas.

- **The new name and mark.** Money Log is now **Hisaab**: the header, the start screen, the lock screen, the page title and the installed app's name. The icon is the letter ह, lime on deep green. An app already on a phone's home screen keeps its old name and icon until it is removed and added again (phones read the name when the app is added).
- **The design system in code.** New tokens in `src/styles/tokens.css` (field and control lines, pressed and disabled colours, danger, the tab pill, the toast action, the hero edge, a pop shadow, the field radius, the dropdown chevron) for light and dark. Fields are 48 px with a visible focus ring and an invalid state; dropdowns have their own chevron with room from the edge; buttons show a press by colour; chips show a tick when on; the toast is left-aligned with its action in lime; tiles, meters (now with the words under the bar) and the bottom bar follow the canvas. Hindi text gets Devanagari fonts and a taller line.
- **Add expense, tidier.** The date sits above the note, *Repeat every month* and *Split with others* are two ticks in one card (the group picker shows only when Split is ticked; it starts ticked when you come from a group), and the old *paste a bank message* line is gone (the one-line box and *Review bank messages* stay). On a phone the sync pill sits in the Overview header, beside the month, instead of the top bar.
- **Udhaar with your Circle.** When you write an udhaar entry, *Who* suggests people from your Circle as you type. With a Circle person, **Share with *name*** is ticked: the entry shows in their Udhaar as a request, and counts for them only once they tap *Accept* (*That is not right* declines it, and you see that). After that either of you can mark it settled or open it again, and both see it. You can delete it unless it is accepted and still open (settle it first). With anyone else, or with the tick off, the entry is private: only you see it, as before. A person's line on the Groups page opens their Udhaar. Shared entries live on the server (sign-in and a connection; offline, the page says they show when you are back). Limits: 200 open shared entries per account, 50 waiting for one person. The table has no policies and no grants; the app reaches it only through functions, and each person sees only entries between them and the other person.
- **Soft sounds.** A short tick when a toast appears and a soft chime when the bell gets something new (at most once a minute). *Settings, Appearance, Sound* turns both off; the choice stays on this phone.
- **UPI id from a QR code.** *Profile* can read your UPI id from a photo of your UPI QR code (*Scan QR* takes a photo, *Upload QR image* uses a saved one); the photo is read on the phone and not kept. A browser that cannot read QR codes says so, and the id is typed as before.
- **Checks:** `npm run check`, `npm test` (484 tests; new ones for shared udhaar, the sound rule and reading a UPI QR), the access tests run against Postgres 16, a build, and screenshots of the built app (Overview, Add expense, Udhaar; phone and wide; light and dark), which caught the hero tile's button losing its text in light mode (fixed: the hero re-points the brand colours too). A shared entry between two real accounts was not tried. Not yet on a real phone.

## Code health (version 1.35)
No SQL, no new package, nothing the app does is different. From `docs/prd-code-health.md`.

- **SonarLint's cognitive-complexity rule (limit 15) is now checked by `npm test`.** `tests/support/complexity.ts` counts it the way SonarJS does today (each function on its own; `||`, `??` and a plain `&&` inside JSX are free) using the parser that ships with Vite, so nothing is added. A new function over 15 fails the test; a function on the list of known offenders (`tests/app/complexity-baseline.json`) that gets worse, or that is already better than its line, fails too, so the list only shrinks. It is empty now. `npm run complexity` prints the numbers; `npm run complexity -- --write` updates the list. The scorer is tested against SonarSource's worked examples and the current rules.
- **The six functions SonarLint flags are split:** the Overview (`HomeScreen`, now one component per tile), the budget meter, Add expense's save, the account card, and the sync engine's `pushDirty` and `pullKeyset`. The same names were on the owner's earlier SonarLint list, which is the best evidence the scorer agrees with the panel.
- **Also split:** 17 plain functions in `core` and `data` and 19 smaller screens, which a stricter first version of the scorer flagged (it had added inner functions into the outer one and counted `||` and `??`; a reviewer found that against SonarJS's rule source). Not needed for SonarLint, but smaller and tested.
- **How it was checked:** the rules in `core` and `data` by the unchanged tests (462 before, 477 now, none edited); the screens by comparing the rendered HTML of 19 pages between the build before and the build after (identical apart from clock-dependent text) and by driving the interactions in the browser; two independent reviews of the diff, whose findings (a timing detail, three comparisons that differ only for a figure that is not a number, three untested branches of the sync engine's `pushDirty`) were put right and tested.
- **Not checked:** the live camera (the browser pane has none), restoring a backup file, a real phone. SonarLint's own panel stays the last word: refresh it in VS Code and compare.

## Keeping it running, and fixes from the phone (version 1.34)
No SQL. From `docs/prd-networth-reliability.md` and the owner's screenshots.

- **Caps count live items only.** A removed goal, top-up, net worth update, due item, income category, Udhaar entry or net worth item used to count toward its cap for ever, until "add" failed with an error nothing could fix. Now only live items count. Removed items are kept for 180 days, so every phone learns of the removal, and are then cleared: when something changes on a phone, and on every pull from the cloud (on both copies, so a cleared removal is not merged back and the phones settle on the same block); the top-ups of a goal cleared that way go with it. A kind keeps up to four times its cap of removed items (the oldest go beyond that), far more than 180 days of use removes. **The price:** a phone that has not synced for over 180 days, or a backup older than that being restored, can bring back something that was removed meanwhile, as live.
- **Failures are visible.** A page that fails to draw shows a crash screen (*Reload*, *Copy report*) instead of a blank page; an error or rejected promise nobody caught shows a banner with *Copy report*. The report is plain text: the error and where it happened, the app version, the page name (no ids, nothing after it in the address, so no pasted message), and the browser, language, online and installed-app facts. It holds none of the person's payments, and the app sends it nowhere: the person decides whether to send it. A browser's harmless layout notice, an error from another site's script, an extension's error and a request the page itself cancelled are ignored.
- **"A new version of Hisaab is ready."** The service worker replaces the app's files as soon as it has them while an open page keeps running the old code. When a later version takes over, a bar offers *Reload* or *Later* (the first takeover, on the first visit, is not an update). An app left open is checked for a new version when it is opened again, at most once an hour. A half-typed payment is lost on reload, which the bar says.
- **Smaller and quicker to start.** Hindi and Hinglish are separate files fetched only when that language is chosen or stored (the main script went from 1,005,739 to 742,453 bytes, 294 KB to 221 KB gzipped); the first screen waits for the stored language's text, English at once. The offline cache still holds both files. The start screen stays 500 ms, not 900.
- **Checks that cover the work.** `npm run check` type-checks the app and the tests (`tsconfig.tests.json`; eleven errors in six test files were fixed), CI runs it, and CI now runs for pull requests into `version/*` branches as well as `main`.
- **Group page, from the owner's phone:** in *Group settings*, *People*, a person's name keeps a line and the buttons wrap under it (they used to squeeze it to a letter per line); the general *Record a payment* button shows only when no line of *To settle up* is yours (otherwise that line's *Record* opens the same form, filled in); *Expenses and payments* reads *you are owed X* in green where you paid and others owe their shares, and *you owe X* in red where someone else paid and you share. Recorded payments stay plain.
- Checked in the browser against the stand-in server; the service-worker update could not be run there (the browser pane cannot register a worker), so that bar was driven by simulated events. Not yet on a real phone.

## Net worth that earns its place (version 1.33)
No SQL. From `docs/prd-networth-reliability.md`.

- **A list, not one number** (Plan page, under the net worth figure): *Add an item* for what you own (Cash and bank, Investments, Retirement, Gold, Property, Other) and what you owe (Loans, Credit card, Other debts), each with a name and a value. Net worth is what you own less what you owe, and it is shown once there are items; with none, the old way (type one number) stays, and every earlier update stays in the history. Items live in the same private block as goals and Udhaar, so they sync, are in the backup, and need no SQL (at most 100).
- **A monthly check-in** (*Check in*): every item with its last value; change what moved and save. What you leave as it is counts as checked today. One save is one point in the history, and a second save the same day replaces that day's point.
- **Loans that pay themselves down:** a loan with an EMI and a yearly rate is worked out month by month from the day its balance was last set (the interest first, the rest of the EMI reduces it; if the EMI does not cover the interest the balance does not fall), shown as *estimated*, and the check-in shows it ready to confirm or correct. Typing a balance resets it. A save or a check-in that leaves the loan at its estimate keeps counting from the day the balance was typed, so no part of a month is lost; typing a balance, or changing the EMI or rate, starts the estimate again from today. The edit screen shows the estimate, not the balance typed months ago.
- **What moved** (the three biggest changes since the last check-in): the arrow follows the item's own number (a card paid down shows a down arrow), the colour says whether net worth got better or worse. **Where it sits:** bars by kind, and cash and bank against everything else.
- **Two honest numbers:** *how long your cash and bank would last* (cash and bank divided by a usual month's spending, the average of the last three whole months that had any; shown only once there is spending) and *your debts as a share of what you own*.
- **Automatic lines, off by default and kept on this phone only:** *Group balances* (what friends owe you less what you owe them) and *Udhaar* (money lent less borrowed) are worked out from what the app already holds, shown under *You own* or *You owe* by their sign, and counted in each check-in. Do not also type them as items.
- **Two figures to know about:** the Overview's *Net worth* tile shows the last saved figure (written by every change and check-in, labelled *As of* its date), while the Plan page works out today's from the items, so between check-ins they can differ by a loan's paydown and the automatic lines. If the last item is removed, the Plan page goes back to the last saved figure, labelled by its date.
- Checked in the browser against the stand-in server (phone and wide width, dark and light, English and Hindi); not yet on a real phone.

## Less typing (version 1.32)
No SQL. From `docs/prd-product-roadmap.md`.

- **In one line** (top of Add expense): type `450 swiggy upi` and press Enter. The first number is the amount (`450`, `1,200`, `₹450`, `1.5k`, `2l` for a lakh); `upi`, `gpay`, `phonepe`, `paytm`, `card` and `cash` set the method; `yesterday` sets the day; the rest is the note, and the category is what you chose the last time for the same merchant, else a well-known word (Swiggy, Uber, BigBasket...), always one of your own categories. It only fills the form: nothing is saved until you tap Save.
- **A bank message in the address** (`#sms=<the message, URL-encoded>`): opening the app at `https://.../#sms=...` goes to Add expense and reads the message as if it had been pasted, once, then clears the address. It rides after the `#`, which a browser never sends to a server. For an iPhone Shortcut: *Get Clipboard* (or the message text), *URL Encode*, then *Open URLs* with `https://<your-address>/#sms=<encoded text>`; the app is checked here only against a simulated address, so try the Shortcut once on your phone. **Caution:** on an iPhone, *Open URLs* usually opens Safari, whose storage is kept apart from the installed home-screen app, so for someone who is not signed in the payment can land in a different copy of the app; signed in, both copies sync to the same account. (An Android share target needs a service-worker change and is not built.)
- **Review several messages together** (*Paste a payment message*, then *Several messages? Review them together*): paste messages separated by a blank line (or one per line when each is a payment), tap *Read them*, tick the right ones, choose a category for any without one, *Save N payments*. A message whose reference matches a saved payment or an earlier one in the list starts unticked ("Looks already saved"); text that is not a payment (an OTP) is skipped. Up to 30 at a time.
- **Safe to spend:** under the hero tile, once there is a budget: *About ₹N a day is safe to spend for the K days left*, where N is (budget, less spent, less what is still to come this month) divided by the days left, today included. What is still to come is unpaid one-off items with an amount that are due in this month and recurring payments not yet logged, savings left out (the budget and the spending leave savings out too); an item left over from an earlier month is not counted. It is a figure to steer by, not a forecast.
- **Monday recap** (Monday and Tuesday): last week (Monday to Sunday) as a card on the Overview: the total (savings left out), the top three categories, and how it compares with a usual week (the average of the four weeks before it that had spending). *Dismiss* hides it for that week (this phone only).
- **Suggested budgets** (Month page, with no budgets yet and last month's spending): *Use last month's spending as my budgets* sets one budget for each of your own categories that had spending last month, rounded up (to the next 100, or 500 above 5,000). Any can be changed afterwards.

## Groups close the loop, and Udhaar (version 1.31)
No SQL. From `docs/prd-product-roadmap.md`.

- **Your share counts in your own Month by itself.** Until now a shared expense reached your budget only if you made it, or tapped *Add my share to my budget* on a friend's. Now, in a group whose switch is on, your share of what others add counts in your Month, budgets, goals, Insights, cash flow and notifications (`useSpendEntries` adds them as private payments of your own, only for the sums: they are not saved, listed or synced). The switch is in *Group settings, In my Month*, kept on this phone, **on for flatmates and couples, off for families and trips**. **It counts from a day on, never backwards:** the day this phone first ran 1.31 for a group that counts by default, or the day you switched a group on, so no past month changes by itself (a flatmate who used to log their rent share by hand does not suddenly see it twice). **Never twice:** an expense you already added by hand (an entry of yours with `share_of` its id) is not counted again, and while the switch is on, the expense dialog says it is counted instead of offering the button.
- **Remind and Pay in settle-up.** On a line where someone owes you, *Remind* opens WhatsApp with the amount and the group in the text, plus your UPI id and a `upi://pay` link when you set your UPI id in *Settings, Profile*. On a line where you owe, *Pay* asks for their UPI id (remembered on this phone) and opens your UPI app with the payee, amount and note filled in; then *Record* notes it. Money never moves through the app, ids never leave the phone except inside a reminder you send, and whether `upi://` and `wa.me` open the right app depends on the phone.
- **Since you last opened.** The top of a group lists what others added, changed or recorded since this phone last looked (up to five, newest first, with "and N more"), and the group list shows "N new". What you had seen is noted when you leave the group page (and the first time ever, so a first visit has no old news), as the keys of the rows (an id and its last change), not as a time: another phone sets the times on its own rows, so an expense made offline and synced later still shows as new. Kept on this phone only.
- **Udhaar** (Overview tile, `/udhaar`): money you lent to or borrowed from anyone (they need not use the app): a name, an amount, which way, a day and a note. Totals of what is open (owed to you, you owe, by person; names that differ only in case or spacing are one person), *Settled* / *Open again*, *Change*, *Delete* (asked first), and *Remind* (a WhatsApp text, with your UPI id if set) on money you lent. Private: items of their own kind (`u`) in the same block as goals, so they sync, merge item by item and are in the backup file, with no new database line. At most 500 live entries (removed ones are cleared after 180 days).

## Getting started, faster logging and reminders (version 1.30)
No SQL. From `docs/prd-product-roadmap.md`.

- **A short welcome** replaces the nine-step tour for a person new to the app: *Choose your language*, then *What do you want to do first?* (Track my spending, Split with others, Both), which lands on Add expense or on Groups. The full tour is still in Settings, About; people who already use the app still get the what's-new tour.
- **An invitation link opens a one-screen start.** Someone who opens a group link while signed out sees *You were invited to a group* with *Create account* or *Sign in* right there; then the join form appears with the code filled in. No tour in between.
- **Add expense:** every category is a chip from the first entry (the ones you use most first, up to 16; *More categories, or a new one* holds the full list and the way to make a new category). The date is *Today*, *Yesterday* or *Another day*. **Save and add another** keeps the form open for the next payment. *paste a bank message* under the amount fills the form from a copied message.
- **The group page has *Add a shared expense***, which opens Add with that group and its usual split chosen (`/add?group=<id>`).
- **A lighter Overview while fewer than five payments are logged:** tiles that would only show an empty invitation (net worth, due soon, insights, goals, cash flow before any income, where it went) and group tiles with no budget and no spending stay out of the way. They appear by themselves at the fifth payment, and every page is still reachable from the menu.
- **Share on WhatsApp** next to *Copy link* for group invitations (Group settings, Invite people) and Circle codes: a `wa.me` link with the text ready; you pick who gets it inside WhatsApp. No phone number is used or sent anywhere.
- **Daily reminder** (Settings, Notifications): pick a time, *Make the reminder file*, open it, and the phone's calendar repeats a daily event ("Log today's spending") with an alert. Nothing is sent from a server and the app stores only the chosen time (on this phone). It is a calendar alert, not a push message: on some phones tapping it opens the browser instead of the installed app. To stop it, delete the event in the calendar.
- **For whoever runs the project:** password-reset and confirmation emails reach only addresses the project's own email can send to (today the owner's). For other people, set up a custom SMTP provider in the Supabase dashboard (Authentication, SMTP).

## Shared goals (version 1.29)
**Needs the SQL at the end of `supabase/schema.sql` run once** (the whole file is safe to run again). Builds on the Circle (1.28). Without the SQL the section on the Goals page says it is not available yet.

- **What it is:** one pot with people from your Circle: one target and one day; each person adds their **own** top-ups; everyone in it sees the total, the bar and what each person put in. It is **not** part of your own plan, net worth or any private total, and your own goals (and the backup file) are unchanged. Shared goals live on the server, so they need sign-in and a connection.
- **Making one** (Goals, *Shared goals*, *New shared goal*): name, target, day after today, your name in it, and who to ask from your Circle (up to 9; 10 people in all). **A person joins only by accepting**; until then they see only the goal's name, target, day and who asked. A person who says no is **not asked again** for that goal; an unanswered invitation lapses after 30 days; leaving the Circle withdraws pending ones. At most 10 invitations wait for one person, at most 3 from the same creator; one person can be in 20 shared goals.
- **Roles:** the person who made it changes it (name, target, day), asks more people, takes someone out (what they put in stays in the total, shown as *left*), withdraws an invitation and deletes the goal for everyone (asked first). Everyone else adds and removes **their own** top-ups and can leave (asked first). The creator deletes instead of leaving.
- **Privacy:** the three tables have no policies and no grants; the app reaches them only through functions, and `my_shared_goals` returns one document: an invitee sees the goal and its maker, a member sees the people (id, the name each gave, state) and every top-up, a person who left sees nothing. A stranger can do nothing. A person's top-up is theirs: nobody else can remove it.
- **Checks:** access tests (`supabase/rls_tests.sql`, section 13); an independent review of the SQL found invitation flooding, a silently dropped top-up on a reused id, `infinity` dates and non-atomic caps, all fixed. Known and accepted: a person who left cannot remove their old top-ups; deleting an account removes its top-ups from the totals and deleting a creator's account deletes the goal; an invitee learns the creator's user id.

## Primary admin and the Circle (version 1.28)
**Needs the SQL in `supabase/schema.sql` run once** (it is safe to run the whole file again): the group functions changed in place, and the end of the file adds the Circle. The app keeps working on the old database (every admin then keeps the old powers, and *Your Circle* says it is not available yet).

- **Primary admin:** every group has one, the person who made it (an older group gets its creator, else its longest-standing admin, when the SQL runs). The primary admin **cannot be removed, cannot be made a plain member, and cannot leave** until they *Make primary admin* someone else (they stay an admin). **Only the primary admin** makes or removes admins, hands the role over, and removes an admin. Other admins still invite people and remove members **whose balance is zero** (the button shows why when it is not: "settle up first: they owe ₹…"). If the primary admin's account is gone, the longest-standing admin sees *Take over as primary admin* (a group with people but no admin: its longest-standing member). A group everyone has left is taken over by the next person who joins with its code.
- **Your Circle** (Groups, then *Your Circle*; `/circle`): the people you can share with. **Everyone you share a group with is in it automatically**, shown by the name they use in that group. **Add anyone else with a code**: *Make a code* gives 20 characters (80 bits), good once and for 7 days, with a link that carries it after the `#`. The other person types it under *Use a code* or opens the link; you are then in each other's Circle (shown by their Profile name). *Remove* takes a linked person out both ways; people from a shared group stay listed through that group. Limits: 100 linked people, 10 unused codes.
- **What a Circle member sees of you: your name only.** The tables have no policies and no grants; the app reaches them only through functions (`circle_new_invite`, `circle_join`, `circle_remove`, `my_circle`) that return an id, a name, whether you linked them and the names of the groups you share. No search by email or name.
- **Checks:** the access tests (`supabase/rls_tests.sql`, sections 11 and 12) cover the primary admin rules and the Circle; an independent review of the SQL found six issues, fixed before release. Shared goals (version 1.29) will build on the Circle.

## Goal delete, payment order and group settings (version 1.27)
- **Delete a goal:** the goal's own screen (tap the goal) has **Delete goal**; sliding it left and tapping the trash does the same. Both ask first, and the goal's top-ups go with it.
- **Sort payments:** *All payments* has a **Sort payments** choice (date either way, amount either way, category A to Z, last added). The choice is kept in `localStorage` (`money-log.payment-sort`) on this phone only: not synced, not in the backup, no database. The default is the day paid, newest first, and the Overview's Recent tile follows the same choice (it used to follow the time a payment was logged).
- **Group settings:** the group page keeps the balances, settling up and the expenses. **Group settings** (top right of a group, `/groups/<id>/settings`) holds, for that group only, **Invite people**, **Usual split** (flatmates), **Trip** dates and closing, **People** (rename yourself, make admin, remove, leave). A person an admin cannot remove yet shows why in words ("settle up first: they owe ₹…").

## Income and cash flow (version 1.26)
**Add** has a **Spent / Received** switch at the top. *Received* is for money that came in; it has its own categories: **Salary, Business / Freelance, Lent back, Cashback, Refund, Interest & dividends, Rent received, Gift received, Other income**, and *＋ New income category…* adds your own (they sync and are in the backup, in the same block as goals, kind `i`; no extra table). Income is private to you: no group, no split, no receipt photos, no *Repeat every month*. An entry can be switched between Spent and Received when you edit it. A new spending category, **Lent to someone**, pairs with *Lent back*.

- **Cash flow** (the Overview card, and the page at `/cashflow` with a month picker): **Money in**, **Money out** (your spending, a shared expense at your own share), **Left** (in minus out) and **Saved** (what went to a Saving category, shown beside the rest and never counted as spending), the share of your income you kept, where the income came from, the biggest payments, and the last six months in and out side by side.
- **Income is never spending.** `budgetEntries` (`core/logic.ts`) leaves income out, and every total of spending (month, budgets, goals, Insights, notifications) is built from it; `core/income.ts` is the one place that adds income up. A test adds income to a month and checks that no existing figure moves.
- **Not income:** a friend paying back a shared expense (the group ledger handles it) and anything inside a group.
- **A message about money received** (*Paste a payment message*) now fills the form on *Received*: the amount, the day, who it came from, and a category when the words say one (refund, cashback, salary, interest).
- **Refunds and cashback count as income** here; they do not reduce the category they came from.
- **The database:** one column, `entries.kind` (`out` or `in`, default `out`), and a rule that income cannot belong to a group (the SQL is at the end of `supabase/schema.sql`, tests in section 10 of `supabase/rls_tests.sql`). The app sends `kind` only for income, so spending keeps syncing before that SQL has been run; income syncs once it has. An entry saved before 1.26 has no kind and is spending.

## Repeat every month (version 1.18)
In Add expense, tick **Repeat every month** (for a private payment) and, besides saving the payment, the app sets it up as a recurring payment: the same category, amount, method and note, on the same day of the month. This month's is the one you just saved, so it first comes up next month, to log with one tap. Change or remove it under Settings, Recurring payments.

## Undo (version 1.17)
After you edit or delete one of your own payments, the message at the bottom has an **Undo** button for about eight seconds: tap it and the payment is back as it was. Not offered for a shared group expense (it is also other people's, and the group has rules about changing it afterwards) or for a payment that has receipt photos (deleting a payment removes its photos for good, and Undo cannot bring them back).

## Insights (version 1.16)
The Insights page (Overview tile, the top menu on a wide screen, and a button on the Month page): your spending over the last 3, 6 or 12 months as bars, the categories that took the most with a small trend line and how this month compares with the same days of last month, this month by group, which days of the week cost most (last 90 days), your biggest payments this month, and how each goal is going. It also says where this month will probably end: it follows last month's shape (rent and EMIs come early), or the plain pace when there is no last month. Shared expenses count at your own share; what you put in a Saving category is not counted as spending. Everything is worked out on the phone from your payments: nothing is sent anywhere. The Overview's month chart got gridlines, a top-of-scale label and a dashed line for the likely month end.

## Language (version 1.15)
Settings, Language: English, Hindi (हिन्दी) or Hinglish (Hindi in Roman letters, the way people write it on WhatsApp). The whole app
changes at once, dates included. What you typed (category names, notes, group names) stays as you wrote it. A text that has no
translation yet shows in English. How texts are added is in `docs/structure.md`, Language.

## The tour (version 1.14)
A new person (no payments or groups yet) sees a ten-step tour of the whole app the first time it opens; someone who already uses the
app sees only what is new since they last saw a tour. Either can be skipped at any step (Escape too), and Settings, About has
"Take the tour" and "What is new" to see them again. Which version's tour was seen is remembered on the phone only.

## Light and dark, colours and type

- **Light or dark:** the sun or moon button at the top switches between them. *Settings, Appearance* also has **Match my
  phone** (the default: the app follows the phone's own light or dark setting, live). The choice is kept on that phone only.
  The right theme is set before the page is first drawn, so a dark phone never flashes white.
- **Colours:** deep green for the big "This month" tile and selected chips, lime for the main buttons and the Add button,
  an off-white page with white cards by day and near-black green-tinted surfaces by night. Red means overspending or debt,
  amber means close to the limit, green means fine. Every text and background pairing is checked at the WCAG AA level
  (4.5:1) by `tests/features/settings/theme.test.ts`, read straight from the files in `src/styles/`, so a later colour change cannot quietly make text
  hard to read. (The pale lime button has a soft ring because its edge alone is low-contrast on a white page; its label is not.)
- **Type:** Outfit, a free font (SIL Open Font License, `src/assets/fonts/OFL.txt`) kept inside the app, about 47 KB in two
  files, so nothing is fetched from the internet and it works offline. It has the ₹ sign, and amounts use its even-width digits.
- To change the look, edit the colour values at the top of `src/styles/tokens.css` (one block for light, one for dark).
- Everything is styled with **Tailwind CSS** classes in the components (version 1.12); the shared building blocks are in `src/ui/styles.ts`.
  What little CSS is left (the colour values, the Tailwind theme, plain element rules) is in `src/styles`. See `docs/structure.md`, Styling.

## Categories and budgets

The app starts with a short list, grouped as the spreadsheet groups them: **Spending** (Rent, Groceries, Eating out,
Transport & fuel, Bills, Shopping, Health, Other), **EMI** (Loan EMI), **Family** (Family support) and **Saving**
(Savings).

- **Add your own** with *＋ New category…* at the end of the category list in *Add expense* (or in the edit dialogs), or in
  *Categories and budgets* under Month. Pick the group it belongs to. A name that only differs in capitals or spaces
  from an existing one counts as the same category.
- **Remove** any category you do not use (the ✕ in *Categories and budgets*). It only leaves the pick list; payments already
  logged keep it and show under "Not in your categories". Add the same name again to bring it back.
- **Budgets:** in *Categories and budgets*, give a category a monthly amount (empty = none). It applies to every month. A
  category with no budget shows "no budget" instead of "over".
- Your categories and budgets sync between your phones (the latest change to each category wins) and are in the backup file.

## What older versions imported from the spreadsheet

Versions up to 1.20 could import blocks of the spreadsheet's *App export* tab (the budget plan, the due list and the net worth
snapshot). From 1.21 nothing is imported any more; the app makes all of it itself. What a phone had already imported is brought
across once, the first time the new version starts there (and the old copy is then deleted from the phone):

- **The due list** becomes due items on Plan, with their ticks (an item you had removed stays removed).
- **The budget plan** becomes the app's budgets: each category's amount for the month nearest to this one is its monthly budget,
  and a category the app did not have becomes one of your own. A budget you had set in the app is kept as it is.
- **Net worth** from the old snapshot was dropped in 1.20 (type it on Plan).

An older backup file that holds these loads the same way. Every phone makes the same items from the same data, so two phones
never end with copies.

## The backup file is the only file in and out

Up to 1.21 payments could be copied into the spreadsheet's Log tab (*Export*, with *Mark as exported* and a list of payments
*changed after export*). From 1.22 that is gone: the app makes everything itself and **Settings, Backup** is the one file that
goes in and out (see *Backups* below). Payments carry an old `exported_at` mark in the database; nothing reads it any more.

## Groups, splits and settling up

*Groups* (bottom bar, or the Groups tile). A group has a kind: **Family**, **Trip**, **Flatmates** or **Couple** (a couple is exactly two people; the others hold up to 20). One person can be in several groups. The kind is chosen when the group is made and shown next to its name. **Couple:** the group page is one line ("Priya owes you ₹1,250"), and Add expense replaces the split editor with four choices: *You paid · 50/50*, *You paid · Priya owes all*, *Priya paid · 50/50*, *Priya paid · you owe all*. **Trip:** optional first and last day (asked when you make the trip, changeable by an admin), a **Trip summary** on its page (what it cost, who paid and whose share it is, where the money went, day by day), and **Close trip** once everyone has settled: a closed trip takes no new expenses and nobody can join it, settling up still works, an admin can reopen it, and it moves to the bottom of the list and out of *Share with* in Add expense. **Flatmates:** a **usual split**, set by an admin (equal, or a percentage for each person adding up to 100); every new shared expense starts from it, and you can still change it for a single expense. Someone who joins later is at 0% until an admin updates it, and the group page says so. **Family:** a **This month** summary on the group's page (what the group spent this calendar month: who paid and whose share, where it went). **Couple on the Overview:** a tile for each couple you are half of (up to two), such as "Priya owes you ₹50", which opens the couple's page. *(See `docs/prd-group-kinds.md`.)* **After updating the app, run `supabase/schema.sql` once more in the Supabase SQL Editor** (it is safe to run again): it allows the two new kinds and the two-person limit of a couple.

- **Make a group:** name it and say what others should call you. You become its admin.
- **Invite:** *Group settings* shows a code (and a link that carries it). Send it only to people you mean to add. The code
  works for 7 days; *Make a new code* replaces it. The link keeps the code after the `#`, which browsers never send to
  any server. The person opens it, signs in (Settings) and confirms the join. This is where sign-ups must be on.
- **Share an expense:** in *Add expense* pick the group under *Share with*, then who paid and how it is split:
  **Equal**, exact **Amounts**, or **Percent**. It is stored as exact rupee shares that add up to the amount. Everyone in
  the group sees the amount, category, note and date, and who paid. Only the person who made an expense can edit or
  delete it, and only while they are in the group. Your own budget counts only your share.
- **Settle up:** the group page shows each person's balance and the fewest payments that settle everyone. *Record a
  payment* notes that someone paid someone outside the app; the app never moves money. Either person can record a
  payment between them; only the person who recorded it can remove it.
- **Leaving:** you can leave once your balance is zero, and an admin can remove a member only at zero. Their earlier
  expenses stay. An expense or payment that names someone who has left is locked (its amount, split and deletion), so
  nobody's balance changes behind their back. The primary admin hands the role over before leaving (see *Primary admin and the Circle*).
- A shared expense must be one you paid or share in; nobody can record a debt between two other people.
- **Add my share to my budget:** tap someone else's expense and the button logs your share as a payment of your own
  (you pick the category), so your Month view includes it. It does not change the group's balances, and
  the button is not offered twice for the same expense.
- **History:** a shared expense keeps a list of who created, changed or deleted it and what changed (amount, split, payer,
  category, note, date). It is kept in the cloud (needs a connection to open), only for groups with two or more people,
  the latest 100 changes per expense. An expense made private again leaves only "taken out of this group", never its values.

Groups need a connection to create, join, leave or remove; expenses and payments inside a group can be added offline
like any other.

## Due list and calendar

*Plan* (bottom bar, or the Due soon and Net worth tiles). **Due soon** is made in the app: **Add an item** takes a payment (with an optional amount) or a to-do and an optional date;
tap an item to change it, tick it when it is done, slide it left to remove it. Overdue first, then by date. Items sync
between your phones (the latest change to each item wins) and are in the backup file. **Add to calendar** makes a calendar (`.ics`) file with an all-day event and an alert for each
dated item that is not done; by default the alert is 2 days before at 9:00, and you can change both. Opening the file
again later updates the same events instead of adding copies. If you finished or removed an item after putting it in a
calendar file, the next file also cancels its event (this phone remembers what it sent; a passed date alone does not cancel).
How a calendar app treats a cancelled event in an imported file varies, and some ignore it.

Above the due list, **Net worth and goals** is made in the app (see the next section).

## Add a payment from a bank message

A web app cannot read your SMS, so you bring the message to it. In *Add expense*, open **Paste a payment message**, tap
**Paste and read** (or paste into the box and tap **Read message**). The form is filled in: amount, merchant (in the note),
date, method and a suggested category, from what you chose for that merchant before or from a few well-known words (Swiggy,
Uber, electricity ...) and only if that category is in your list. Check it and tap Save; nothing is saved for you.

- The message is read on the phone and goes nowhere. Money coming in, one-time passwords and messages with no amount fill
  nothing and say so; a balance is never taken as the amount.
- The bank's reference number is kept at the end of the note, so pasting the same message twice warns you.
- It is built for the common Indian formats (UPI, card, ATM, bank transfer). A message it cannot read just says so; send an
  example and the reader can be taught it (`src/features/payments/smsParse.ts`, tests in `tests/features/payments/smsParse.test.ts`). The plan is in
  `docs/prd-paste-message.md`.

## Net worth and goals, on Plan (version 1.20)

The top of the Plan page is *Net worth and goals*, both typed in the app (nothing is imported; the old net worth block from the
spreadsheet's App export tab is gone).

- **Net worth card:** the latest figure large, the day it was true, how much it went up or down since the update before, a line
  through the last 12 updates, and **Update net worth** (an amount, which may be negative, and a day that is not in the future).
  Every update is kept: **Earlier updates** lists them, slide one to the left to remove it. It is also the Overview's *Net worth* tile.
- **Goals:** **Add a goal** is on the same page, right under the card, with the short-term and long-term lists and the monthly plan
  described below. The old `/goals` address opens Plan; the Overview's *Goals* tile does too.
- **Where it is stored:** net worth updates are items of their own (kind `n`: amount, day) in the same `goals` block as goals and
  top-ups, so they sync (merged item by item, the latest change to each item wins), are in the backup file and need no new database
  line. A backup made before 1.20 that still holds the imported net worth block loads fine; that block is ignored.

## Goals and a plan (version 1.10)

Short-term and long-term goals made in the app, with a plan of what to set aside each month. Built in five steps (see
`docs/prd-goals.md`).

- **The data** (step 1): a goal is a name, a target amount and a target date (and an optional amount already saved);
  top-ups are items of their own, so two phones adding one at the same time keep both; goals sync as one more block
  (merged item by item, the latest change to each item wins), are in the backup file, and need the database line above.
- **The goal lists** (step 2, now on the Plan page; `/goals` opens it): goals in two lists, **short term** (due within 12 months)
  and **long term**, moving from long to short by themselves as the date gets close. Each shows what is saved of the target, a
  bar, the date, and one line: *Needs ₹11,250 a month for 8 months* (rounded up to the rupee, counting this month), *Reached*,
  or *The date has passed*. Saved is the starting amount, plus top-ups, plus payments you log in the goal's linked
  category from the day the goal was made; log a saving as a payment *or* add it as a top-up, not both. Tap a goal to change it;
  slide it to the left and tap the trash to remove it.
- **Top-ups** (step 3): **Add to this goal** takes an amount and a day (not in the future); the top-ups made are listed under the
  goal (*Top-ups (2) · ₹7,500*), and slide to the left removes one. They count towards the goal at once.
- **The plan** (step 4, a card at the top of the goals): the monthly amount for each goal that still needs money (nearest
  date first), the total a month, and one sentence against this month's Saving budget (the Saving group's planned amounts): *covers
  it, with ₹X to spare*, *is ₹X a month short*, or that no Saving budget is set. A goal past its date is left out until the date is
  changed. It is plain division, with no interest or returns.
- **The Overview tile** (step 5): *Goals* shows the nearest short-term goal that still needs money (else the nearest one that
  does, else the nearest), with its saved amount, a bar and what it needs a month; with no goals it invites you to make one. It
  opens the goals on the Plan page.

## Receipt photos

In *Add expense*, **Take photo** or **Choose photo** before saving, or add and remove them later when you edit a payment (up
to 3 photos per payment). Each photo is drawn again at most 1,600 pixels on its longest side and saved as JPEG under 1 MB,
which also removes its location, camera and time. It is saved on the phone first, shows *Waiting to upload* until it has
reached your private Supabase Storage, and works offline. Photos of a **private** payment are visible only to you; photos of
a **shared** expense are visible to the members of that group, and stop being visible to them the moment the expense is made
private again or deleted. Deleting a payment deletes its photos, and the app then removes the files from Storage.

Limits: 3 photos per payment, 300 photos per account (each at most 1 MB, so at most 300 MB; the app counts photos because the
database cannot see real file sizes), and the free plan's 1 GB for the whole project. Settings shows the space used by every
photo you can see and warns at 80%. Photos are not in the backup file. Because Storage files can
only be removed through the Storage service, a payment cannot be hard-deleted in the database while its photos' files remain,
and deleting a user in the dashboard leaves their files behind (see the security notes).

## Notifications

The **bell** at the top (next to the sync pill, on every page) shows how many things need you now and opens the **Notifications**
page. Nothing is sent from a server: the list is worked out on the phone from the data it already holds, so it works offline and on
the free Supabase plan. It does not buzz the phone when the app is closed (that would need web push, which needs a server).

| Kind | Shows when | Opens |
| --- | --- | --- |
| Due items | not done and overdue, due today, or due within 3 days | Plan, due list |
| Recurring payments | this month's day has come and it is neither logged nor skipped | Settings, Recurring payments |
| Budgets | a category (not Saving) has used 80 percent of its budget this month, or gone over | Month |
| Goals | not reached and its date has passed or is within 30 days, or it is behind (the share of time gone is more than 25 points ahead of the share saved) | Plan, goals |
| Group balances | in a group with company, you are owed or you owe at least ₹1 | that group |
| Net worth | the latest update is more than 30 days old (nothing entered yet: no reminder) | Plan, net worth |
| Backup | payments on the phone and no backup downloaded for 30 days | Settings, Backup |
| Sync | the last sync failed, or changes have waited more than a day | Settings, Cloud sync |
| Sign-in on another device | a session on another device that began in the last 7 days (this phone's own never counts) | Settings, Password and sessions |

The page lists *Needs attention*, then *Coming up*, then *Reminders*. The cross on a row **dismisses** it for good, **on every phone**,
until the situation changes (the key of a notification holds the stage or the month: a due item that goes from "soon" to "overdue", or
a new month, brings it back). **Settings, Notifications** has one switch per kind and *Show dismissed notifications again*; the
switches sync too. Dismissals and switches are items of the `goals` block (kinds `k` and `s`; the newest 500 dismissals are kept),
in the backup file and with no new database line. When a backup was last downloaded is kept on the phone only. The rules are in
`src/core/notifications.ts` and `docs/prd-notifications.md`.

## Login history

Settings, *Password and sessions* (when signed in) shows, under the password form, **Login history**, read from the server's own records so
it cannot be changed from the app:

- **Signed in now:** every session that is still signed in, with the device and browser ("Chrome on Mac", "Safari on iPhone"), when it
  began and when it was last active, and *This phone* on this phone's own session. A device is known only for a session that is still
  signed in: Supabase does not keep it for past sign-ins.
- **Recent activity:** the last 30 events of the sign-in record, each with its time: signed in, account created, password reset link
  asked for, account or password changed, signed out, a sign-in ended. No IP address is shown or returned.

If you see a sign-in you do not know: change the password and use *Sign out other devices*. A sign-in on another device also shows on
the notification bell for a week (dismiss it once you know it is you).

It is two read-only database functions, `my_sessions()` and `my_sign_in_log()` (the end of `supabase/schema.sql`; run the file again
after updating to 1.25). They run as the database owner because the `auth` tables are closed to the app, return only the signed-in
person's own rows (chosen by `auth.uid()` inside the function), and cannot write anything. Until they exist the section says *Not
available yet* and everything else works; if the server's record turns out to be switched off for the project, *Recent activity*
says *No sign-in record yet*.

**Switch account was removed in 1.25:** it only erased this phone's copy and asked for another sign-in, which *Sign out and erase this
phone* already does. One phone still holds one account's data.

## Profile

Settings, *Profile*: a round picture with your initials, your name (it fills "your name in this group"), the email of the account, an
optional **WhatsApp number** and what this phone holds. The number must be an **Indian mobile number**: `+91` is fixed beside the
field and you type 10 digits starting with 6, 7, 8 or 9 (a pasted `+91 98765 43210`, `91...` or `0...` is accepted too). It is not
verified and nothing is sent to it. A number saved before this rule (another country code) is kept until you save the profile again,
and the screen says so; saving with the field empty removes it.

Signed in, the name and number are also kept **in your account** (the `profiles` table: one row per account, readable and changeable
only by that account, with the account's email copied beside them by the database) and follow you to your other phones; the latest
change wins. The table is created by `supabase/schema.sql` (run it again after updating to 1.23); until it exists the rest of the
app syncs as usual and the profile waits on the phone (the sync status counts it as one waiting item). A number that is not an
Indian one is never sent: the row carries none.

## App lock

Settings, *App lock*: a 4-digit PIN (up to 1.22.0 it could be 4 to 8 digits; such a PIN still unlocks). The PIN screen submits by
itself at the fourth digit. A PIN set before 1.22.1 does not know its length yet, so the first unlock after the update needs the
Unlock button; the length is remembered after that. The app starts covered by a PIN screen and covers itself again when you come
back after the time you choose (every time, after 1 minute, or after 5 minutes). *Away* means the app was in the background **or
closed**: opening or refreshing it again inside that time does not ask for the PIN (the phone notes, every 10 seconds while the app
is open and unlocked and when it is left, when it was last in use; the lock screen itself does not count). *Every time* always asks. After 4 wrong tries each further one makes you wait
longer (30 seconds, then 1, 2, 4... up to 15 minutes). It is a privacy screen, **not encryption**: the data stays readable in
this browser's storage to anyone who can open its developer tools, so your phone's own lock is what protects it. A forgotten PIN
cannot be recovered: you erase this phone's copy and sign in again (what is in the cloud stays).

## If someone forgets their password

**Changing a password you know:** *Settings, Password and sessions, Change password* (you are signed in, so no old password is
needed).

**Forgot it:** on the Sign in form, tap **Forgot your password?**, enter the email, and tap *Email me a reset link*. Open the
link **on that phone**: the app signs the person in and shows "choose a new password" in Settings. The link works once and runs
out quickly. It needs the **Site URL** set in Supabase (step 1.4), and Supabase's free built-in email only sends to your own
team's addresses, at most 2 an hour, so today this works for the project owner. For anyone else, either add your own email
service (step 1.4), or reset the password yourself in Supabase's **SQL Editor** (read the line, put the real address in, Run):

```sql
update auth.users
set encrypted_password = extensions.crypt('a-long-temporary-password', extensions.gen_salt('bf'))
where email = 'person@example.com';
```

Then the person signs in with that temporary password and changes it at once in *Settings, Password and sessions*. This is
the usual way to set a password directly in Supabase, written for its standard setup (the password functions live in the
`extensions` schema), but it has **not been tried on a real project**, and neither has the emailed link on the real one (only
against a stand-in for Supabase). The SQL Editor keeps a copy of what you ran: delete that snippet afterwards, and do not use a
password the person uses anywhere else.

## Updating the app

After a new version is published, open the app twice: the first open fetches the new files in the background, the
second one uses them.

## Backups

Settings, **Download backup** saves one JSON file with all *your own* payments (not other people's shared expenses),
the three plan blocks, the Done marks and your categories and budgets. It does not include receipt photos. Keep one in iCloud Drive now and then. **Restore** merges it back in (newer
copies win).

**The free Supabase plan does not back up your database automatically** (daily backups, kept for 7 days, start with the paid
Pro plan; checked on Supabase's backup pages on 10 Nov 2026). Supabase's own advice for Free projects is to export regularly
with its command-line tool, so this JSON file is your safety copy: download one now and then, and after anything important.
Photos are not in it; they live only in Supabase Storage.

**Free projects are paused when they go quiet.** Supabase pauses a Free project that has had too little database activity over
a week (it emails you about a week beforehand); using the app daily counts as activity. A paused project can be resumed from
the Supabase dashboard (Organizations, the project, Resume project) for up to a year after it was paused. Until you resume
it, sync stops but logging on the phone keeps working and catches up afterwards.

## Developing

```bash
npm ci           # install exactly the versions in package-lock.json
npm run dev      # local dev server (local-only mode unless you create .env.local, see .env.example)
npm test         # tests: logic, blocks, groups and splits, dashboard figures, and sync against a stand-in for Supabase
npm run check    # type check, the app and the tests
npm run complexity   # which functions are too hard to read (SonarLint's limit of 15); -- --write updates the list after a cleanup
npm run build    # production build into dist/
```

The code is laid out in layers (`core`, `data`, `ui`, `features`, `app`, `routes`); `docs/structure.md` explains the layout and
how to add a feature, and a test keeps it that way.

`tests/support/mock-supabase.ts` is a small stand-in for the Supabase sign-in, REST and group-function endpoints the app uses.
It records how those APIs are understood to behave; it is not the real service. `npm run e2e:build` plus
`npm run e2e:serve` serve a build that talks to the stand-in, for checking in a browser.

## Security notes

- The only secrets are the sign-in session tokens stored in this browser's IndexedDB. The page itself holds only the
  public Supabase URL and key. Your password is sent to Supabase when you sign in or change it and is never kept in the app
  or in the repository; Supabase stores only a hash. The free plan does not check passwords against known leaks, so the app
  refuses short, very common and email-like passwords itself.
- Sessions: Supabase keeps a signed-in device signed in until it signs out; the free plan cannot time sessions out. Settings,
  *Password and sessions* signs out your other devices or every device (a device that is open at that moment drops out when it
  next renews its sign-in, within about an hour) and changes the password. Since 1.25 the same page lists where the account is
  signed in now and what happened to it lately (from the server's own sign-in record). The "sign out other devices and everywhere" calls are written to Supabase's documented sign-out
  options but are checked here only against my stand-in server: try them once on your own project.
- Every table has row-level security, and `supabase/rls_tests.sql` checks it. You read and write your own private rows
  and nothing else of anyone's. A shared expense or payment is readable by the current members of its group and changed
  only by its creator. Groups and memberships change only through database functions that check the rules (a valid code,
  an admin, a zero balance). The anonymous role has no access. The group functions run with the rights of the database
  owner, which must bypass row-level security (Supabase's `postgres` role does); the test script checks this.
- Members of a group see what they are meant to: the amount, category, note, date and payer of shared expenses, and each
  other's chosen names. They never see your private payments, your plan, or your email address. Recording a payment
  between two people needs no confirmation from the other: this is meant for groups of people who trust each other.
- Because the key is public and sign-ups are open while you invite people, each account is capped (20,000 payments and
  2,000 recorded group payments; 20,000 card rows; plan data only under eight known names; at most 10 groups made and 20 people per group),
  so a stranger's account cannot fill the free database. For stricter control keep sign-ups off except when inviting.
- Receipt photos: the Storage bucket `receipts` is private, JPEG only, 1 MB per file. A file can be uploaded only into your
  own folder and only for a photo you declared first; you can read your own files and those on shared expenses of groups you
  are in; you can remove only your own. Declaring a photo needs a payment of yours, and the 300-photo cap and the "purged only
  once the file is gone" rule stop an account from hiding stored files to make room for more. These rules are tested against a
  stand-in for Storage, not the real service, so check one upload, one view and one delete on your own project first.
- **Do not delete a user in the Supabase dashboard** if they have shared expenses or receipt photos: it would delete their expenses and so
  change everyone else's balances (the database refuses it while others recorded them as payer). Ask them to leave their
  groups after settling up instead.
- A Content-Security-Policy limits the page to its own files and your one Supabase address. There are no third-party
  scripts, fonts, analytics or images.
- The service worker caches only this app's own files. Requests to Supabase are never cached.
- When two phones edit the same payment, the latest edit wins, on the phones and in the database alike (the database
  ignores a write older than the stored one). Sign out and Erase affect only the phone you use them on. Sign out asks whether to also erase this phone's copy of your data (choose erase before handing the phone over or signing in with another account).
- Packages are installed with a lockfile and without install scripts. Workflow actions are pinned to major versions;
  pin them to commit SHAs if you want stricter supply-chain control.

## Not built

Push notifications (reminders are the due list and the calendar file).
