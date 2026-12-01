# PRD: Hisaab 2.4 — paying by card, and the card bill

**Status:** built as 2.4.0, from the fourth draft. An independent check of the third found 25 gaps (overpayments, changing the main card, leaving a group, set-up and sync); all are answered here, and the bill rules were run on 20,000 random cases. Branch `version/2.4` from `main`. Needs SQL: one new private table, and one more allowed block name.

## The owner's words
1. 1 Dec 2026: "when i select the card as the payment method, how does that work ? is it just for record or is that is linked with the credit card, count as the due of the card for that person who paid it; for example if i add a 3000 amount in personal or in the group and paywith the card, in the net worth it should count as the credit card due, of the person who paid the and also ask the bill due of the card; also this should link to the credit card a new default category in the expense".
2. The answers of 1 Dec:
   - **Several** credit cards.
   - **Debit card:** yes, its own option.
   - **Bill:** from a statement day and a due day per card.
   - **Which card:** picked each time, the last one used already picked.
   - **In a group** the others see only *Card*.
3. The choices of 1 Dec:
   - **Past months stay as they are:** "Yes, keep them".
   - **One release,** not two.
   - **The screens are drawn first.**
   - **The plan is checked once more** before building: yes.

## Today (checked by running the code)
| Case | What happens |
|---|---|
| ₹3,000 by card, your own, or a group expense you paid | ₹3,000 more owed on the card, once *Set up accounts* in Plan has *Card* on a credit card and a category for its bill; otherwise only a label |
| Your flatmate paid by card | On their card, if they set one up; never on yours |
| A shared expense set up as, or logged from, a repeat | Keeps no way of paying, so it leaves the bank instead of the card (wrong) |
| Spending, after the bill is paid | ₹6,000 for ₹3,000 spent: the purchase and the bill both count (wrong) |
| A second credit card, a debit card, a bill day, a reminder, a built-in category | None: there is one *Card* |

## What you will see
**1. Settings, Cards.** Add each card: its name, *Credit* or *Debit*. No card number is asked.
- A credit card asks for its statement day and due day, **what you owe on it today, and how much of that is the last bill still to pay** (0 if it is paid). On the statement day itself it asks which statement that bill is.
- It asks *Did you log the purchases in it here?* With *No*, paying that opening amount counts as spending, because nothing else did.
- A debit card asks which bank account it is on, if net worth has one.
- One credit card is the main one. Edit a card or stop using it later; old payments keep its name. Works with Plan and Net worth off.

**2. Add, and Edit.** *UPI · Credit card · Debit card · Cash · Other*. *Credit card* shows your credit cards by name, *Debit card* your debit cards; the one used last on this device is picked. With one there is nothing to pick. With no card set up there is one *Card*, as today, with a link to add yours. `card`, `credit`, `debit` in the one-line box pick the kind.
- **Received** can land on a credit card (a refund, cashback): it lowers what you owe, and counts as received, as a refund does today.
- **A bank message** *payment received on your card* opens *Pay the bill*, not a purchase. A refund to a card opens Received on it.

**3. In a group,** the same choice when you paid. Others see *Card*, nothing else.

**4. A repeat, and what a friend adds.**
- **A shared repeat you pay** has *I pay with*, set when you add it or later on the group page. Every month of it, whoever logs it, goes on that card, from the first month not logged yet; a logged month stays where it was.
- **A shared expense you paid that somebody else added,** or that was logged from a repeat, has *I paid with* when you open it: a card, UPI, Cash or Other. Only you see it. Until you say, it leaves the bank, whatever your friend chose. The card's page lists the ones waiting.
- **Your own repeating payment** keeps its card too.

**5. The card's page** (Settings, Cards; and Plan when it is on):
- each bill still to pay, with its due day, an overdue one first; what is on the next bill; the payments of each; any credit on it;
- **Pay the bill:** opens Add with the amount, *Credit card bill*, that card, and UPI. A part payment leaves the rest due. It cannot be paid from a credit card;
- **Somebody else paid it:** lowers what you owe, no spending;
- **The bank says something else** asks for **the total printed on the statement** and compares it with everything owed at the end of that day, before later payments. Then which it is: *a payment I did not log* or *a fee or interest* (added as one expense on the statement day), *a refund* (Received, on the card), or *it is on the next bill* (pick the payments; what you owe does not change). For the opening bill it changes the opening figures and adds nothing. A correction stays listed, and can be made smaller or removed when you log the forgotten purchase.

**6. Reminders.** On the bell and in the Overview's *Due soon*: *HDFC bill ₹12,400, due 5 Dec*, from 3 days before until it is paid, then overdue, each bill on its own. They show with Plan off too. The app has no push messages, so a reminder shows when you open it.

**7. Credit card bill, built in.** Paying it is *moved* money, not spending: left out of spending, budgets, cash flow's out, Insights, safe to spend and the totals on *All payments*. Month says it in one line (*₹12,400 paid to cards, not counted*).
- **Only up to what is owed on the card.** Pay ₹12,400 when ₹8,000 was logged: ₹4,400 counts as spending and does not lower the card. The card's page asks about it: *a purchase I did not log* (leave it, or give it a category) or *I paid ahead* (then it is moved, and stays on the card as a credit).
- **Only your own private payment,** not a group expense and not a share you added, to a card set up here, from its set-up on. Past months do not change.
- **Your own category for the bill keeps working:** one of that name becomes this one; another one the card already has in net worth (*HDFC bill*) stays a bill category for that card. The built-in one cannot be removed while a card is set up.
- **A repeating bill payment** is not held back from safe to spend. One typed in the due list by hand still is, until it is done.

## How the bill is worked out
One ledger per card, walked in order: by day; within a day purchases, then money back, then bill payments; then by when it was made. Every device gets the same.
- **It starts** with what was owed at set-up (last bill, and since). What is dated after the set-up day counts, and on that day what was logged after setting up. Anything before is already in what you owed.
- **A purchase goes on** the bill of the first statement day on or after it. Moved to the next bill, the payment keeps *that bill's date*, so changing its day later does not move it again.
- **A bill payment, or money back, pays** the oldest bill first. Of a bill payment, what is more than everything owed is spending (or a credit, when you say you paid ahead). What is more of money back is a credit. A credit pays the next purchases.
- **An unpaid bill stays,** overdue, when the next one comes.
- **A statement or due day of 29 to 31** is the last day of a shorter month. **The due day** is the first such day after the statement. Changing either applies from the next statement; older bills keep theirs.
- **A payment for a later day** counts from its day.
- **Owed now** is the sum of the bills less the credit. Logging, changing or deleting something of an earlier day can change how much of a later bill payment was spending; that is right, and only the months of those payments change.

| Set up 1 Dec: ₹12,000 owed, ₹9,000 of it the last bill, purchases logged; statement the 25th, due the 15th | Owed | To pay | Next bill |
|---|---|---|---|
| that day | 12,000 | 9,000 by 15 Dec | 3,000 |
| a forgotten purchase of 28 Nov is logged | 12,000 | 9,000 by 15 Dec | 3,000 |
| ₹4,000 paid | 8,000 | 5,000 by 15 Dec | 3,000 |
| ₹2,000 refunded to the card | 10,000 | 7,000 by 15 Dec | 3,000 |
| ₹7,000 bought, bill paid in full | 10,000 | nothing | 10,000 |
| ₹7,000 bought, not paid, 26 Dec | 19,000 | 9,000 overdue, and 10,000 by 15 Jan | 0 |
| bill paid, ₹800 bought on the 25th | 3,800 | 3,800 by 15 Jan | 0 |
| the same, *it is on the next bill* | 3,800 | 3,000 by 15 Jan | 800 |

## Net worth
- **Worked out from accounts:** the card's figure is its ledger. An existing *Credit card* item is linked when you add the card, so it is never there twice, and the check-in does not ask about it. A debit card takes from its bank account.
- **Typed, or off:** adding a card changes nothing in net worth. A card alone never switches it to worked out.
- *Why it moved* uses the same rule as spending for what is a bill.
- **Changing a debit card's bank, or the main card,** applies from that day; the accounts are confirmed at their figures first, as *Change* does today.

## Decisions
- **`Card` stays the only word on the server.** A new way of paying would be refused by the database, and a phone on an older version drops a payment whose way of paying it does not know: a flatmate's balances would be wrong. So which card, and credit or debit, is kept privately beside the payment.
- **Nothing already logged moves.** A payment by *Card* from before the first card was set up goes where it goes today, also when that is a bank account.
- **How a payment of yours was paid** is the first of these that answers:
  1. what you said for it: the card named (while its way of paying is *Card*, for one you added), or *I paid with* (for one somebody else added, or logged from a repeat with no way of paying on it);
  2. for one logged from a shared repeat with no way of paying on it: what *I pay with* was for the month it was logged for;
  3. for one **you** added: its way of paying (*Card*: the card that was main on its day; none: the bank);
  4. for one somebody else added, dated after your first card was set up: the bank, and it waits on the card's page. Before that, as today.
- **A card is always stored with the payment, also the main one,** and the main card with the day it became main, so changing it moves nothing.
- **All of it counts only while you are the payer.** Undo brings back the card too.
- **Leaving a group keeps your card right:** for an expense somebody else added, the private row also keeps its amount and day, used when the expense is no longer on the device.
- **The card a bill pays** and the card a purchase is paid with are two fields. A bill payment naming none (a repeat, a 2.3 device) pays the card that was main on its day.
- **Not planned:** EMI on a card, reward points, limits, reading statements, push messages, card numbers.

## Data
- **`cards`, a block of its own,** like categories: the cards, their days (each with the day it starts), which is main from when, corrections, *I pay with* of each shared repeat per month it starts on, the card of each private repeat, and the link to a net worth item. Kept here because 2.3 drops fields it does not know from repeats and account settings. Limit 256 KB, as the others. Only the block's name is added to the database's list.
- **`card_links`, a private table:** id, owner, the payment, how it was paid, the card paid with, the card paid to, the bill it was moved to, *paid ahead*, and the kept amount and day; removed ones stay as marks. Unique by owner and payment, with no foreign key, so two offline devices cannot refuse each other and nobody can learn whether another has one. Row-level security on and forced, owner only; a cap of its own.
- **Sync:** pulled and pushed on their own, whatever the other steps met, not with the other blocks: a refused payment cannot stop them, and they cannot stop a payment.
- **On the device** they are kept where groups and repeats are, so the device's database keeps its version (a new one could open the app empty while an old tab is open). In the backup, and erased with the rest. A backup restored into another account gives payments new ids: the links follow, and an expense a friend paid by *Card* loses its way of paying there.
- **Notices** use the existing *due* kind: a new kind would make 2.3 drop the whole notice setting.

## Risks
- **Your own devices on 2.3** put every card payment on the first card, show other figures and can record a wrong point in the net worth history just by opening Plan. Update all your devices before adding a card; the Cards page says so and asks. Other people's devices are not affected.
- **A purchase never logged** is on the bank's bill and not on ours. *The bank says something else* is for that.

## Pull requests (into `version/2.4`)
1. The logic, with tests: cards, the ledger, bills, what counts as spending (one rule, used everywhere).
2. SQL with its access tests (every field above, at once), sync, backup, restore, erase.
3. Settings, Cards; Add, Edit, undo, bank messages; lists. Kept unreachable until the spending rule and the card's page are in.
4. *I pay with* on repeats, *I paid with* on a friend's expense, the kept copy.
5. The card's page, *Pay the bill*, *The bank says something else*, reminders, the built-in category; then Cards is opened.
6. Hindi and Hinglish, README, the what's-new card, release 2.4.0.

The SQL runs on the live project, with the owner's yes, before 2.4.0 is merged into `main`. The access tests that count the blocks change with it.
