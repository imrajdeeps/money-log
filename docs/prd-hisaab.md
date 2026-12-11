# PRD: Hisaab (money-log)

**Status:** 11 December 2026. **Live: 2.5.3** (website on GitHub Pages; Android APK built by GitHub, a test APK until the release key is set). This document describes the whole product as it stands, the rules it keeps, and what comes next. The per-version detail lives in `README.md` and the other `docs/prd-*.md` files; the build list is `docs/todo.md`. Edit this file to its new state with each release.

Repository: `imrajdeeps/money-log` (public, code only). Website: `https://imrajdeeps.github.io/money-log/`.

---

## 1. What Hisaab is

A personal and shared money log for India, on the phone first. Log a payment in about five seconds, see the month against your budgets, split costs with family, flatmates, a partner or a trip, and keep a plan (goals, what is due, net worth) in the same place. It works offline, syncs between your devices when signed in, and never moves money itself.

**The one-line promise:** *write it down in five seconds, know where the month stands, and settle up without arguments* (the app's line: *Hisaab barabar*).

### 1.1 Problems it solves
| Problem | How Hisaab answers it |
|---|---|
| Logging is slow, so it stops | Amount first, category chips, one-line entry (`450 swiggy upi`), bank-message reading, repeats, *Save and add another* |
| The month's budget is a surprise at the end | Month page against budgets, *safe to spend per day*, likely month end, alerts at 80% and over |
| Shared costs cause friction | Groups with splits, balances, fewest payments to settle, reminders with a UPI link, history of every change |
| Small loans to friends are forgotten | Udhaar, private or shared with the other person, who accepts it |
| Savings, debts and goals live in a spreadsheet | Plan: goals with a monthly plan, a due list with a calendar file, net worth worked out from accounts |
| Credit card bills double-count spending | Cards: a bill is money moved, not spending; the bill is worked out from a ledger per card |
| Money apps feel like they watch you | No analytics, no third-party scripts; data stays on the device and in the owner's own database |

### 1.2 Goals
1. Logging a payment takes under five seconds for the common case.
2. Every total (Month, budgets, cash flow, Insights, net worth) follows one rule each, and two devices always show the same figures.
3. Shared money is fair and visible: everyone in a group sees the same balances; nobody's balance changes behind their back.
4. Private stays private: a group sees only shared expenses; nothing about a person's own money reaches anyone else.
5. It keeps working offline and on Supabase's free plan.

### 1.3 Non-goals
- Moving money (no payments, no bank connection, no UPI collect). Hisaab only opens a UPI app with the details filled in.
- Investment or tax advice.
- Push messages from a server (the free plan has no server; reminders use the calendar, and, from Android A3, local notifications).
- Reading bank SMS by itself. A browser cannot, and on Android Google Play Protect refuses to install a downloaded app that asks for SMS access (tested on the owner's phone, A2a, 11 Dec 2026). Messages come in by *Paste a payment message* or, in the Android app, *Share, Hisaab*.
- Analytics or tracking of people. (The admin dashboard, Backroom, shows counts only; see its own PRD.)

---

## 2. Who it is for

| Who | What they need |
|---|---|
| **The owner** (primary user and operator) | Fast daily logging, budgets by group (Spending, EMI, Family, Saving), cards, net worth, goals; runs the Supabase project and releases |
| **Family** | A shared family group: who paid this month, where it went; private spending stays private |
| **Flatmates** | Rent and bills with a usual split (equal or percentages), repeating every month, settle-up with reminders |
| **A couple** | A two-person group with four one-tap split choices and one balance line |
| **Trip friends** | A trip with dates, a summary (who paid, whose share, day by day), and closing it once settled |
| **Anyone lent money** | Udhaar: a record of who owes whom, even if the other person does not use Hisaab |

People can use Hisaab **without an account** (everything on the device) or **with an account** (sync between devices, groups, Circle, shared udhaar, shared goals, receipt photos).

---

## 3. Product principles (the rules every feature keeps)

1. **Local-first.** Everything is written to the device first (IndexedDB) and synced later. The app opens and logs offline.
2. **Latest edit wins, everywhere.** Phones, the database (`keep_latest_edit` trigger) and local edits agree; an edit is stamped later than what it replaces, so a device with a slow clock still wins.
3. **One rule per figure.** A bill is not spending; income is never spending; savings are not spending; a shared expense counts at your share. Each rule lives in one place in `src/core/` and every screen uses it.
4. **Nothing changes the past by itself.** New settings count from a day on (a card's set-up, *In my month*, an account's start date); past months stay as they were.
5. **The database enforces access, not the app.** Row-level security on every table, forced; group and shared actions only through checked database functions; tested by `supabase/rls_tests.sql`.
6. **Ask before anything that cannot be undone;** offer Undo for everything else.
7. **Plain words.** Texts say what happens, in English, Hindi and Hinglish.
8. **No new package without the owner's yes;** packages are installed from the lockfile without install scripts.
9. **Parts you do not use stay out of the way.** Settings, Features turns parts on or off; a part that is off is hidden, never deleted.

---

## 4. Platforms and architecture

| | |
|---|---|
| **Website / PWA** | Vite, React 19, TypeScript, Tailwind CSS, TanStack Router and Virtual. Installable on iPhone (Safari, Add to Home Screen) and Android (Chrome, Install app). Service worker caches the app's own files only |
| **Android app** | The same web app inside Capacitor 8.6.3 (`android/`), app id `io.github.imrajdeeps.hisaab` (debug builds `.debug`). Built by `npm run android:apk` or GitHub Actions (`android.yml`); signed with the owner's release key from repository secrets. No service worker inside it; nothing goes to Android backup |
| **Backend** | Supabase (free plan): Postgres with row-level security, Auth (email and password), Storage (private `receipts` bucket). No server code of our own beyond SQL functions |
| **Hosting** | GitHub Pages from `main`, deployed by GitHub Actions after tests and build |
| **Code layout** | Layers `core` < `data` < `ui` < `features` < `app` < `routes`; features talk only through their `index.ts`; enforced by a test (`docs/structure.md`) |
| **Fonts and assets** | Outfit (bundled, offline), Devanagari fonts for Hindi; nothing loaded from elsewhere |

**Content-Security-Policy:** the page talks only to itself and the one Supabase address; one inline script allowed by hash.

---

## 5. Features

### 5.1 Navigation and the Overview
- Every page has its own address (`/`, `/month`, `/plan`, `/payments`, `/add`, `/groups`, `/groups/<id>`, `/circle`, `/udhaar`, `/cashflow`, `/analytics`, `/notifications`, `/networth`, `/settings/<part>`), so refresh, back and bookmarks work.
- **Phone:** bottom bar with Groups, Home, Month and Plan (Udhaar when Plan is off, All payments when both are off); the round **+** in the middle opens Add expense. **Wide screen:** links along the top.
- **Overview:** a dashboard of tiles packed without holes (`core/bento.ts`): This month (hero, with spending by day, last month by the same day, likely month end, safe to spend per day), the four groups, Net worth, Recent payments, Due soon, Where it went, Groups, Udhaar, Goals, Cash flow, Insights, Couple tiles, Recurring (Log / Skip), Monday recap. While fewer than five payments are logged, empty tiles stay hidden.
- **Welcome** for a new person: language, then *what do you want to do first* (track spending, split, both). A short tour (seven cards) and *What is new* (this month's releases) live in Settings, About.

### 5.2 Logging a payment (Add expense)
- **Spent / Received** switch. Amount first, with the cursor ready; categories as chips (most used first, up to 16); *Today / Yesterday / Another day* (up to a year ahead: a later day counts in its month at once and in accounts from its day); note; way of paying (UPI, Credit card, Debit card, Cash, Other, and which card).
- **In one line:** `450 swiggy upi`, `1.5k`, `2l`, `yesterday`; fills the form, saves nothing until Save.
- **A bank message:** *Paste and read* fills amount, merchant, date, method and a suggested category; reference number kept to warn about duplicates; OTPs and balances are never taken as amounts. *Review several* reads up to 30 at once. A message can also arrive in the address (`#sms=`) and, from 2.5.3, through *Share, Hisaab* on Android.
- **Repeat every month** (private or shared), **Split with others** (pick a group, who paid, Equal / Amounts / Percent; stored as exact rupee shares).
- **Receipt photos:** up to 3, shrunk to under 1 MB JPEG (location and camera data dropped), kept on the device until uploaded to the private bucket; need sign-in with sync. 300 per account.
- **Save and add another** keeps the form open. **Undo** for about 8 seconds after an edit or delete of your own private payment (not for shared expenses or payments with photos).
- **All payments:** search (words in any order, amounts), filters (month, category, method), sort, count and total; virtualised for thousands of rows.

### 5.3 Income and cash flow
- Income has its own categories (Salary, Business / Freelance, Lent back, Cashback, Refund, Interest & dividends, Rent received, Gift received, Other income, plus your own). Always private: no group, split, photos or repeat.
- **Cash flow** page: money in, money out (your share of shared expenses), left, saved, share of income kept, where income came from, biggest payments, six months side by side; what is still upcoming is said.
- Income never moves a spending figure (one rule: `budgetEntries`).

### 5.4 Categories and budgets
- Built-ins: Spending (Rent, Groceries, Eating out, Transport & fuel, Bills, Shopping, Health, Lent to someone, Other), EMI (Loan EMI), Family (Family support), Saving (Savings). *Credit card bill* is added by cards.
- Add your own (pick its group); remove from the pick list (payments keep it); a monthly budget per category (empty = none). Amber from 80%, red when over.
- **Rename** (2.5.2) your own categories from Month or Budgets: moves your private payments, repeats, budget, cards' bill categories, goals and account settings; group expenses keep the old name. Picking an existing name **merges** (budgets add up; cannot be undone; asked first). Refused when it would turn spending into a card bill or a transfer into an account.
- **Suggested budgets:** last month's spending, rounded up, in one tap.

### 5.5 Month, Insights
- **Month:** the four groups and every category against its budget, any month (`?m=2026-12`), narrowed to one group (`?g=Saving`); says what it leaves out from groups (and offers *Count it from the 1st* or *Leave it out*, with Undo); what is upcoming this month.
- **Insights:** 3/6/12 months of spending, top categories with trend, this month vs the same days last month, by group, by weekday (90 days), biggest payments, goals, likely month end. Worked out on the device.
- **Safe to spend:** (budget − spent − still to come this month) ÷ days left. **Monday recap:** last week against a usual week.

### 5.6 Groups
- **Kinds:** Family, Trip, Flatmates (up to 20 people) and Couple (exactly two). One person can be in many groups.
  - **Couple:** one balance line; four split choices in Add; an Overview tile per couple (up to two).
  - **Trip:** optional dates; trip summary; *Close trip* once settled (no new expenses, nobody joins; admin can reopen).
  - **Flatmates:** usual split (equal or percentages to 100) set by an admin.
  - **Family:** this month's summary.
- **Joining:** a code good for 7 days, or a link carrying it after `#`; Share on WhatsApp. Needs Supabase sign-ups on while inviting.
- **Roles:** a primary admin (the creator; cannot leave or be removed until handing over), admins (invite, remove members at zero balance), members. Leaving only at a zero balance. An expense naming someone who left is locked.
- **Settling up:** balances; *Simplify repayments* on (fewest payments) or off (pair by pair, with what each payment is for); *Record a payment* (any day up to a year ahead); **Remind** (WhatsApp text with your UPI id and a `upi://pay` link) and **Pay** (opens the UPI app filled in). The app never moves money.
- **Repeats in a group** (rent you share): log or skip each month on the server so it counts once whoever taps first; change amount, day or split from the next month; stop.
- **Your share in your own Month:** per group *In my month* (on for flatmates and couples, off for family and trips), from a chosen day, never backwards and never twice.
- **History:** who created, changed or deleted a shared expense and what changed (latest 100 per expense, cloud only). **Since you last opened:** what others added or changed.
- Only the person who made an expense edits or deletes it; anyone in it can record payments between themselves.

### 5.7 Circle, Udhaar, shared goals
- **Your Circle:** everyone you share a group with, plus people linked with a one-time code (80 bits, 7 days). A Circle member sees your name only. Limits: 100 linked people, 10 unused codes. *Show udhaar amounts* per person (off by default, per device).
- **Udhaar:** money lent or borrowed, with anyone (they need not use Hisaab): name, amount, direction, day, note; totals by person; settle, open again, remind. **Private by default;** with a Circle person, *Share with* sends it as a request that counts for them only once they accept. Caps: 500 live private, 200 open shared, 50 waiting for one person.
- **Shared goals:** one pot with up to 10 people from your Circle; each adds their own top-ups; joining only by accepting; the creator edits, invites, removes and deletes. Not part of anyone's private totals.

### 5.8 Plan (goals, due list, net worth)
Plan has three tabs, each switchable in Settings, Features: **Net worth, Goals, Due.** Plan and Net worth start off for new accounts.
- **Goals:** name, target, date, optional amount already saved; top-ups; a linked category counts payments from the day the goal was made; short term (within 12 months) and long term; *needs ₹X a month for N months*; a monthly plan against the Saving budget.
- **Due list:** payments or to-dos with optional amount and date; overdue first; **Add to calendar** makes an `.ics` file (alert 2 days before at 9:00 by default) that updates the same events and cancels finished ones. **Daily reminder** file: a daily calendar event to log spending.
- **Net worth:**
  - Items you own (cash and bank, investments, retirement, gold, property, other) and owe (loans, credit card, other debts); automatic lines for group balances and udhaar (optional).
  - **Accounts worked out, never typed** (2.3): set up once where income lands and what each way of paying takes from; a figure = confirmed on its day + payments since + interest (FD, RD, PPF) or a market value; counting from a chosen day; below zero allowed.
  - Loans with EMI and rate estimate their own paydown.
  - **Monthly check-in** on the bell (market values, a yes/no per bank, items kept by hand).
  - **Why it moved:** saved, markets, interest, everything else; *moved, not changed*.
  - **History** (`/networth`): chart, every update, change or delete with Undo, *Looks wrong?* for outliers; up to 400 points with room made from the oldest worked-out ones.
  - Runway (how long cash and bank would last) and debts as a share of what you own.

### 5.9 Cards and the card bill (2.4)
- Cards by name (no number), credit or debit; statement and due day; what is owed and how much is the last bill.
- A bill payment is **money moved, not spending**, up to what is owed; above it counts as spending until you say you paid ahead. One rule for every total (`core/cardView.ts`), from the card's set-up on.
- One ledger per card, walked in order (`core/cardLedger.ts`), so every device gets the same bill. *Pay the bill*, *Somebody else paid it*, *The bank says something else*.
- In a group, others see only *Card*; which card is kept privately (`card_links`).
- A category is one card's bill at most; *Not a bill* takes it off (2.4.2).

### 5.10 Notifications (the bell)
Worked out on the device, offline, no server: due items, recurring payments due, budgets at 80% or over, goals behind or near their date, group balances, net worth not updated for 30 days, no backup for 30 days, sync failing, a sign-in on another device (7 days), the monthly check-in, shared-goal invitations, card bills from 3 days before. Dismissals and per-kind switches sync to every device. Soft tick and chime (Sound can be off).

### 5.11 Settings
| Part | What it does |
|---|---|
| **Cloud sync / account** | Create account or sign in with email and password (10+ characters; common and email-like passwords refused); forgot password by email link (works only for addresses Supabase's built-in mail can reach until custom SMTP is set) |
| **Password and sessions** | Change password; sign out other devices or everywhere; **login history** (live sessions with device, last 30 sign-in events; no IP shown) |
| **Profile** | Name, optional Indian WhatsApp number, UPI id (typed or read from a QR photo); synced to the `profiles` table |
| **App lock** | 4-digit PIN, ask every time / after 1 / after 5 minutes away; growing waits after wrong tries; **fingerprint or face** through a passkey on the device (website only for now). A privacy screen, not encryption |
| **Features** | Plan, Net worth, Goals, Due, Udhaar, Insights and cash flow on or off; follows the account |
| **Categories and budgets, Recurring payments, Cards** | As above |
| **Notifications** | One switch per kind; daily reminder file; show dismissed again |
| **Appearance, Language, Sound** | Light / dark / match device; English, Hindi, Hinglish; sound on or off |
| **Backup** | Download one JSON file (your own payments, plan blocks, categories, budgets, repeats, goals, cards); Restore merges it (newer wins). Photos not included. In the Android app (2.5.3) through Android's Save to screen |
| **About** | Version, tour, what is new, **Guide (SOP)**: every procedure with 228 pictures, searchable, offline |
| **Sign out / Erase** | Sign out asks whether to erase this device's copy; erase affects only this device |

### 5.12 Reliability features
- Crash screen with *Reload* and *Copy report* instead of a blank page; a banner for uncaught errors. The report holds no payments and is sent nowhere by the app.
- *A new version of Hisaab is ready* bar (website), checked at most hourly.
- Caps count live items only; removed items kept 180 days so every device learns of the removal, then cleared.

### 5.13 The Android app
- **2.5.1:** the same app as an APK, offline from its own files, same Supabase project; links that leave the phone point at the website; Back closes a dialog first; nothing to Android's cloud backup.
- **2.5.3 (A1):** our own small plugin, no new packages. Backup through Android's *Save to* screen; calendar files through the share sheet (counted as sent only when an app is picked); **Share into Hisaab** from Messages, a bank app or the gallery (text read into Add expense; a picture becomes a receipt photo); **long-press shortcuts** *Add expense, Add income, This month* in the app's language. Every way in waits behind the PIN.
- **A2a, done:** a test build that asked for SMS access was blocked by Play Protect on the owner's phone (*App blocked to protect your device*). The owner chose share-in only, so **A2 (reading bank messages) is not built.**
- **Planned:** **A3** reminders while the app is closed (local notifications); **A4** fingerprint unlock and hiding in Recents (a widget later); **A5** update notice and app links. Distributed as an APK from GitHub.

---

## 6. Data and sync

### 6.1 Where data lives
- **On the device:** IndexedDB holds payments, blocks and the sign-in; `localStorage` holds device-only choices (theme, sort, sound, *In my month*, PIN state).
- **In Supabase (when signed in):**

| Table | Holds |
|---|---|
| `entries` | payments (private and shared): amount, category, method, note, date, kind (out/in), group, payer, shares, repeat link |
| `plan_blocks` | per-account JSON blocks under known names: categories (`mine`), recurring, goals (goals, top-ups, net worth items and updates, due items, udhaar, income categories, notification settings, features), cards |
| `groups`, `group_members`, `group_invites`, `settlements`, `group_repeats`, `entry_history` | groups and everything in them |
| `circle_links`, `circle_invites`, `shared_udhaar`, `shared_goals`, `shared_goal_members`, `shared_goal_topups` | sharing between people, reached only through functions |
| `card_links` | which card paid a shared expense (only yours to read) |
| `receipts` + Storage bucket `receipts` | photo records and files |
| `profiles` | name, WhatsApp number, email copy |
| `super_admins` | the one Backroom admin (see the Backroom PRD) |

### 6.2 Sync rules
- Pull then push; the latest `updated_at` wins on the device and in the database; blocks merge item by item.
- Groups and shared actions go through `security definer` functions that check the rules (code valid, admin, zero balance, in the group).
- **Caps per account:** 20,000 payments, 2,000 recorded group payments, 20,000 card rows, 10 groups made, 20 people per group, plan data only under known block names, 300 photos.

### 6.3 Backups
The JSON backup is the user's safety copy: the free plan has no automatic database backups. Supabase pauses a free project after a week with no activity; logging continues on the device and syncs after it is resumed.

---

## 7. Security and privacy

- Only public values in the page (Supabase URL and publishable key); never a service key. Session tokens in IndexedDB.
- Row-level security on every table, forced; anonymous role has no access; shared tables have no policies and no grants (functions only). Tested by `rls_tests.sql` on every change and on the live project.
- A group sees shared expenses (amount, category, note, date, payer) and chosen names; never private payments, plans or emails. A Circle member sees a name only.
- Sign-ups on only while inviting; *Confirm email* off (Supabase's free mail cannot reach others), so accounts are capped against strangers.
- No analytics, no third-party scripts, fonts or images. The crash report is copied by the person, never sent by the app.
- PIN and fingerprint hide the app; they do not encrypt it (the phone's own lock protects the data).
- Deleting a user in the Supabase dashboard is unsafe when they have shared expenses or photos (it would change others' balances).
- The public repository never holds personal data: no real names, amounts, group names, card bank names, UPI ids or plan numbers.

---

## 8. Non-functional requirements

| Area | Requirement |
|---|---|
| Speed | Main script about 221 KB gzipped; Hindi and Hinglish load only when chosen; start screen 500 ms |
| Offline | Logs, edits and reads offline; syncs when back |
| Accessibility | Every text and background pairing at WCAG AA (4.5:1), checked by a test; visible focus; 48 px fields |
| Languages | English, Hindi, Hinglish for every text; the guide is English only |
| Code health | SonarLint cognitive complexity ≤ 15 per function, checked by `npm test`; layer rules checked by a test |
| Tests | `npm run check` (types for app and tests) and `npm test` (745 tests at 2.5.3), sync against a stand-in Supabase (`tests/support/mock-supabase.ts`), access tests in SQL |
| Devices | iPhone and Android browsers, installed PWA, the Android APK; phone and wide layouts; light and dark |

---

## 9. How it is built and released

- Every change on a branch and a pull request; **never straight to `main`** (main is what Pages deploys).
- **Version branches:** `version/<n>` collects one to five feature PRs (squash), then one release PR into `main`.
- **SQL:** lives in `supabase/schema.sql` (safe to run again) with tests in `supabase/rls_tests.sql`; run on the live project only with the owner's yes, then the tests must end `ALL ACCESS TESTS PASSED`.
- **Big features:** discuss, write a PRD, get an independent flaw-hunt, then build; drawings first where there is a new screen.
- Mid-work requests go on `docs/todo.md` first.
- CI runs on PRs into `main` and `version/*`; Android builds on pushes to `main` and by hand.

---

## 10. Roadmap

| Version | What | State |
|---|---|---|
| **2.5.3** | Android A1 (files, share-in, shortcuts), the rename sync refactor | released 11 Dec 2026 |
| **2.6.0** | Backroom phase 2: the daily count, on by default with a switch (see the Backroom PRD) | planned |
| **2.7.0** | Backroom phase 3: Report an issue and Send feedback (one-way) | planned |
| 2.5–2.8 | **Accounts and investments:** *Into* on each payment, *Invested* beside the value, selling and closing, interest worked out in steps, cash in hand | plan and drawings done; waits for the owner's answers |
| later | Android A3 to A5 (A2 not built: Play Protect blocks SMS access) | planned in `docs/prd-android.md` |

### Open bugs and small items (from `docs/todo.md`)
- Erase on this device leaves the group switches behind.
- Net worth *Up since 1 Dec* starts from the last day Plan was opened.
- Settling ahead: leaving a group before a recorded payment's day loses it; removing an upcoming payment is silent for the other person.
- Cards: nine small things from the second 2.4 review (none gives a wrong total in ordinary use).
- *In my month* that follows the account across devices (needs a per-period choice).
- SonarQube report cleanup.

---

## 11. Not yet verified

- **Real phones:** 2.2 repeats in a group; 1.30–1.32 calendar alerts opening the app, `upi://` and `wa.me` links, the iPhone Shortcut for `#sms=`, two real accounts in a flatmates group, Hindi texts; 1.27–1.29 a second person in a group, Circle codes, shared goals.
- **Android:** the signed release APK on the owner's phone (needs the release key and three secrets); A1 on a real phone; the signed-in receipt-photo path through Share.
- **Supabase:** custom SMTP so reset and confirmation emails reach people other than the owner.

---

## 12. Open questions for the owner

1. **Version numbers:** the investments plan held 2.6 to 2.8, and Backroom phase 2 and 3 are now 2.6.0 and 2.7.0. Which comes first?
2. **Data protection:** counting on by default (2.6.0) has not been checked against India's DPDP Act, 2023.
3. **Email:** set up a custom SMTP provider, or keep password resets owner-only?
4. **Play Store:** Hisaab now asks for no SMS access, so a Play listing is possible (a Play Console account, $25 once). Stay APK-only?

---

## Appendix A: version history (short)

| Version | Main change |
|---|---|
| Releases 1–5 (before 1.14) | Quick log, month vs budget, sync; groups, splits, due list, net worth; receipt photos, history, PIN; own categories and budgets; email and password sign-in |
| 1.14–1.18 | Tour, language (Hindi, Hinglish), Insights, Undo, repeat every month |
| 1.20–1.22 | Net worth and goals in the app; nothing imported; backup is the only file in and out |
| 1.23–1.25 | Profile, login history |
| 1.26 | Income and cash flow |
| 1.27–1.29 | Group settings, primary admin, the Circle, shared goals |
| 1.30–1.32 | Welcome, WhatsApp invites, daily reminder; your share in your Month, Remind and Pay, Udhaar; one-line entry, review messages, safe to spend, Monday recap |
| 1.33–1.35 | Net worth items and check-in; crash screen, update bar; code health |
| 2.0 | New name Hisaab, new design, shared udhaar, sounds, UPI from QR |
| 2.1 | Groups first, Features switches, net worth history, simplify repayments |
| 2.2 | Repeats in a group |
| 2.3.0–2.3.9 | Net worth worked out from accounts; later-day expenses, income and settlements; repeat months; what Month leaves out |
| 2.4.0–2.4.2 | Cards and the bill, the guide (SOP), accounts below zero and start dates, *Not a bill* |
| 2.5.0 | Udhaar on the Overview and Circle, Plan in tabs, fingerprint or face |
| 2.5.1 | Android APK |
| 2.5.2 | Rename or merge a category; the debug APK named Hisaab; Backroom phase 1 SQL |
| 2.5.3 | Android: saving files, Share into Hisaab, long-press shortcuts |

## Appendix B: glossary
- **Block:** a JSON document per account in `plan_blocks`, merged item by item.
- **Udhaar:** an informal loan to or from someone.
- **Circle:** the people you can share udhaar and goals with.
- **In my month:** whether your share of others' group expenses counts in your own Month.
- **Check-in:** the monthly confirmation of account values.
- **Backroom:** the separate, counts-only admin dashboard.
