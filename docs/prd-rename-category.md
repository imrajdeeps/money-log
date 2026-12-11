# PRD: rename a category you added

**Status:** planned and checked by an independent flaw-hunt (goals, accounts and unsafe merges added); the owner said "Yes, build it" (10 Dec 2026). Part of 2.5.2 if built before that release goes out.

## The owner's words (10 December 2026)
"also provide a way to update the category name", "that are added by the user only". Then, asked how: move every payment to the new name; only the owner's own payments, not group expenses; offer to merge when the new name is already a category; *Rename* in the category menu on the Month page and in Budgets.

## What the owner sees
- **Where:** *Rename* in the menu that opens from a category on the Month page (beside *Set budget*), and beside each of the owner's own categories in *Budgets*. Not on built-in categories (Rent, Groceries and the rest keep their names), not on a removed one, and not on *Credit card bill* (card bills are found by that name).
- **Renaming:** a small form with the name filled in, the same rules as adding one (`checkName`: length, no clash with a hidden key). *Save* says what will move: *Rename Gym to Fitness? 23 payments, its budget and 1 repeat move to Fitness.* After it, a toast: *Renamed to Fitness.*
- **The name is already a category** (one of the owner's, or a built-in one): *Fitness is already a category. Move Gym's 23 payments, its budget and 1 repeat into Fitness, and remove Gym?* Budgets add up (capped at the largest budget allowed). This cannot be undone (which payments were Gym is not kept), and the question says so. Into a built-in category, or one of another group (Spending, Family, EMI, Saving), the payments take that category's group, and the question says so (*They will count under Saving*).
- **A merge is refused** when it would change what the payments are: when either category is a card's bill category or is sent into a net worth account, unless both go to the same card or account; and never into *Credit card bill*. A new name that a card or an account still holds (one removed from the pickers keeps its place there) is checked the same way. The message says why and what to change first.
- **A change of letters only** (*gym* to *Gym*): only the spelling is kept anew; nothing else moves (the app already treats both spellings as one).
- **Before it starts** the app syncs once (when signed in and online), so edits waiting on other devices have arrived. If that sync changes what the rename would be (say *Fitness* arrived from another phone, so a rename became a merge), nothing is done and the new question is shown.
- **Goals** that count the category are listed in the question; on a merge they count all of the other category from then on, its earlier payments too.
- **Nothing else changes:** totals, months and insights read the new name; the website and the Android app behave the same.

## What moves, in one change
1. **The category itself:** the new name gets the old one's group (Spending, Family, EMI, Saving) and budget (a merge adds the budget to the other's); the old name is marked removed (`x: 1`), so other devices drop it when they sync.
2. **The owner's own payments outside groups** with that category (`group_id` empty): category rewritten, each saved and synced like an edit. Group expenses keep their category: they belong to the group and others see them.
3. **Repeats** (`recurring`) in that category.
4. **Cards:** a credit card whose bill is logged under that category (`cats`) gets the new name instead, and so does the category list of the card's net worth line.
5. **Goals:** a goal that counts a category's payments (`goal.c`) counts the new name, so its progress does not drop.
6. **Net worth accounts:** an account that a category's payments go into (`settings.cat`, an SIP into a fund) gets the new name, so net worth does not change.
7. Deleted payments move too, so an undo of a deletion does not bring the old name back.
8. **Which payments:** the owner's own (`isMine`), not in a group, spending only (income has its own categories); a payment that records the owner's share of a group expense (`share_of`) moves too.
9. The old item is marked removed with its budget set to 0, so a device that still has it cannot count the budget twice. The rename is refused if it would pass the limit of kept items (`MAX_ITEMS`), as adding one is.

## Limits, said plainly
- **Group expenses keep the old name** (the owner's choice: they belong to the group). On the Month page the old name then shows as its own line for those group expenses, with no budget. The owner accepted this (folding them into the new name would need a list of renames in a new block on the server, one line of SQL).
- **Edits waiting on another device:** a payment is saved whole and the latest change wins. An edit made offline on another device to a payment in this category, synced after the rename, puts the old name back on that one payment; one made before the rename but synced after it loses to the rename. The sync before renaming makes this rare, not impossible. A payment back in the old name can be edited to the new category.
- **Group expenses in goals and twins:** a goal counts the owner's share of group expenses too; those keep the old name, so after a rename a goal stops counting them. A payment of the owner's that matched a group expense as its twin no longer matches by category, so the Month page may offer to count that group expense again.
- **Small things:** a budget notice dismissed under the old name shows again under the new one; amounts typed in Budgets and not saved for the two categories of a rename are cleared; cards sync on their own, so for a moment another device may count a bill as spending.
- **Many payments:** a category with hundreds of payments syncs them all once; the app saves them in one batch and the sync sends them as usual.
- The change history of each payment (kept by the database) shows the category change, as for any edit.

## Checks
- Pure functions in `core/categories.ts` (rename, merge) and a planner that lists what moves, with tests: rename, merge into own and into built-in, a merge across groups, letters-only change, a name that fails `checkName`, the item limit, group expenses and income untouched, `share_of` payments moved, deleted payments moved, card `cats` and the card's net worth line renamed and not doubled, goals and accounts renamed (progress and net worth the same before and after), budgets added and capped on merge, the old name removed with budget 0, a refused merge (bill or account on one side).
- The app in a browser: rename and merge from both places.
- Two devices on the stand-in server (`tests/data/renameSync.test.ts`, with the writing code the app runs, `src/data/renameStore.ts`): the other phone gets the new name, budget, payment and repeat and loses the old name; a merge adds the budgets there too; an edit made offline before the rename loses to it, as said under Limits.
- `npm run check`, `npm test`, complexity, Hindi and Hinglish for every new text, the guide (`public/sop.html`) gets one rule under Categories, with its picture retaken.
