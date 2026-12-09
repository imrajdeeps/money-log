// Takes the guide's screenshots: opens the built app on the stand-in server with made-up people, follows every step of public/sop.html that
// happens in the app, and rings what is tapped. Run it when a screen changes: npm run sop:build, then npm run sop:shots. It writes
// public/sop/<procedure>-<step>.webp and puts each picture under its step in public/sop.html.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startMock } from '../mock-supabase.ts';
import { openBrowser } from './browser.ts';
import type { Page } from './browser.ts';
import { PASSWORD, seed } from './seed.ts';

const at = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const PORT = 54390;
const only = process.argv[2] ?? ''; // the start of a procedure's name: only those are taken again
const OUT = at('public/sop/');
mkdirSync(OUT, { recursive: true });

const mock = await startMock({ staticDir: at('dist-sop/'), port: PORT });
const ids = await seed(mock.url);
for (const i of mock.state.invites.values()) i.expires_at = '2026-12-20T10:00:00.000Z';
// shared entries of Udhaar, which the stand-in server does not keep
const shared = (state: string, mine: boolean, n: number, note: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, mine, way: 'gave', amount: 500, date: '2026-12-10', note, who: 'Meera', who_id: '00000000-0000-4000-8000-0000000000aa', state, settled: false, settled_by_me: false });
const udhaar = JSON.stringify({ entries: [shared('invited', false, 1, 'Movie'), shared('active', true, 2, 'Auto')] });
const browser = await openBrowser(mock.url, '2026-12-14T10:00:00', `{ const F = window.fetch; window.fetch = (u, o) => (String(u).includes('_udhaar') ? Promise.resolve(new Response(String(u).includes('my_shared') ? ${JSON.stringify(udhaar)} : 'null', { status: 200, headers: { 'content-type': 'application/json' } })) : F(u, o)); }`);
const failed: string[] = [];
let taken = 0;

type Do = string | [path: string, js?: string];
/** One step's picture: go somewhere (a path) and do something there (js), then ring the target. */
async function step(p: Page, id: string, n: number, how: Do | null, target?: string, o?: { pad?: number; full?: boolean }): Promise<void> {
  try {
    if (Array.isArray(how)) { await p.go(how[0], 1500); if (how[1]) await p.js(how[1]); } else if (how) await p.js(how);
    const file = `${id}-${n}.webp`;
    if (!only || id.startsWith(only)) { await p.shot(OUT + file, target, o); taken++; }
  } catch (e) { failed.push(`${id} ${n}: ${(e as Error).message.slice(0, 420)}`); }
}
const signIn = async (p: Page, who: string) => {
  await p.go('/settings/account', 2600);
  await p.js(`await T.type('Email', '${who}@example.com'); await T.type('Password', '${PASSWORD}'); T.all('button[type=submit]')[0].click(); await T.sleep(2600)`);
};
const B = (t: string, i = 0) => `T.btn(${JSON.stringify(t)}, ${i})`;
const F = (t: string, i = 0) => `T.field(${JSON.stringify(t)}, ${i})`;
const X = (t: string) => `T.text(${JSON.stringify(t)})`;
const BOX = (t: string) => `T.box(${JSON.stringify(t)})`;
const tap = (t: string, i = 0) => `await T.tap(${JSON.stringify(t)}, ${i});`;
const type = (l: string, v: string, i = 0) => `await T.type(${JSON.stringify(l)}, ${JSON.stringify(v)}, ${i});`;
const flat = `/groups/${ids.flat}`;
const trip = `/groups/${ids.trip}`;
const pair = `/groups/${ids.pair}`;
const card = (id: string) => `/settings/cards?card=${id}`;
// 2.5: Plan is in tabs: a step there opens its tab first
const W: Do = ['/plan', tap('Net worth')];
const G: Do = ['/plan', tap('Goals')];
const D: Do = ['/plan', tap('Due')];

async function asha(p: Page): Promise<void> {
  await signIn(p, 'asha');
  const r = 'start-here-your-routine';
  await step(p, r, 1, ['/'], B('Add expense'));
  await step(p, r, 2, null, B('Notifications'));
  await step(p, r, 3, null, BOX('Last week'));
  await step(p, r, 4, ['/month'], X('Eating out'), { pad: 160 });
  await step(p, r, 5, [flat], BOX('To settle up'));
  await step(p, r, 6, ['/'], BOX('Recurring payments'));
  await step(p, r, 7, ['/month'], B('Count it from 1 Dec'));
  await step(p, r, 8, [card(ids.blue)], B('Pay the bill'));
  await step(p, r, 9, W, B('Check 3 numbers'));
  await step(p, r, 10, ['/settings/backup'], B('Download backup'));

  const fs = 'start-here-first-settings';
  await step(p, fs, 1, ['/settings/profile'], B('Save profile'), { pad: 260 });
  await step(p, fs, 2, ['/settings/features'], F('Plan'), { pad: 170 });
  await step(p, fs, 3, ['/month'], B('Categories and budgets'));
  await step(p, fs, 4, ['/settings/cards'], B('Add a card'));
  await step(p, fs, 5, ['/settings/lock'], F('Ask for a PIN'));
  await step(p, 'start-here-use-a-second-device', 2, ['/settings/account'], X('Synced'));
  await step(p, 'start-here-use-a-second-device', 3, [`${flat}/settings`], BOX('In my month'));
  await step(p, 'start-here-update-the-app', 3, ['/settings/about'], X('Version'));

  const a = 'payments-add-an-expense';
  await step(p, a, 1, ['/'], B('Add expense'));
  await step(p, a, 2, ['/add', type('Amount in rupees', '450')], F('Amount in rupees'));
  await step(p, a, 3, tap('Groceries'), B('Groceries'));
  await step(p, a, 4, tap('Credit card'), B('Credit card'));
  await step(p, a, 5, null, B('Today'));
  await step(p, a, 6, `await T.type('What was it for?', 'Vegetables');`, F('What was it for?'));
  await step(p, a, 7, null, B('Take photo'));
  await step(p, a, 8, null, B('Save payment'));
  const l = 'payments-expense-for-a-later-day';
  await step(p, l, 1, ['/add', tap('Another day') + `const d = T.all('input[type=date]')[0]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(d, '2027-01-05'); d.dispatchEvent(new Event('input', { bubbles: true })); await T.sleep(300);`], `T.all('input[type=date]')[0]`);
  await step(p, l, 2, null, X('Upcoming: it counts'));
  const m = 'payments-money-received';
  await step(p, m, 1, ['/add', tap('Received')], B('Received'));
  await step(p, m, 2, type('Amount in rupees', '62000') + tap('Salary'), B('Salary'));
  await step(p, m, 3, null, B('Another day'));
  await step(p, m, 4, tap('Refund') + tap('Credit card'), B('Credit card'));
  await step(p, m, 5, null, B('Save income'));
  const re = 'payments-repeat-every-month-private';
  await step(p, re, 1, ['/add', `await T.tick('Repeat every month');`], F('Repeat every month'));
  await step(p, re, 2, ['/'], B('Log'));
  await step(p, re, 3, ['/settings/recurring'], B('Change'));
  const ol = 'payments-one-line-entry';
  await step(p, ol, 1, ['/add', type('In one line', '450 swiggy upi')], F('In one line'));
  await step(p, ol, 2, `T.field('In one line').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await T.sleep(500);`, F('Amount in rupees'));
  await step(p, ol, 3, null, B('Save payment'));
  const bm = 'payments-from-a-bank-message';
  const sms = (amt: string, who: string, ref: string) => `Rs.${amt} debited from A/c XX4321 on 13-12-26 to VPA ${who}@icici (UPI Ref ${ref}).`;
  await step(p, bm, 2, ['/add', tap('Paste a payment message')], B('Paste and read'));
  await step(p, bm, 3, type('Payment message', sms('450.00', 'swiggy', '633112')) + tap('Read'), X('Filled in'), { pad: 200 });
  await step(p, bm, 4, ['/add', tap('Paste a payment message')], B('Several messages'));
  await step(p, bm, 5, tap('Several messages') + type('Payment messages', [sms('450.00', 'swiggy', '733112'), sms('1200.00', 'bigbasket', '733113'), sms('300.00', 'uber', '733114')].join('\n\n')), B('Read them'));
  await step(p, bm, 6, tap('Read them'), `T.all('input[type=checkbox]')[1]`, { pad: 190 });
  await step(p, bm, 7, null, `T.all('button').find((b) => /^Save \\d+ payments/.test(b.textContent.trim()))`);
  const ph = 'payments-receipt-photos';
  await step(p, ph, 1, ['/add'], B('Take photo'));
  await step(p, ph, 2, null, B('Save payment'));
  await step(p, ph, 3, ['/settings/receipts'], BOX('Space used'));
  const ch = 'payments-change-delete-undo';
  await step(p, ch, 1, ['/payments'], B('Petrol'));
  await step(p, ch, 2, tap('Petrol'), B('Save changes'));
  await step(p, ch, 3, type('Amount in rupees', '950') + tap('Save changes'), B('Undo'), { full: true });
  await p.js(tap('Undo')).catch(() => undefined);
  const fp = 'payments-find-a-payment';
  await step(p, fp, 1, ['/'], B('See all'));
  await step(p, fp, 2, ['/payments', type('Search payments', 'milk')], F('Search payments'));
  await step(p, fp, 3, null, `T.all('select')[1]`);
  await step(p, fp, 4, null, B('Clear filters'));

  const mo = 'month-and-budgets-read-the-month';
  await step(p, mo, 1, ['/month'], B('Previous month'));
  await step(p, mo, 2, null, B('Spending'));
  await step(p, mo, 3, null, X('Eating out'), { pad: 170 });
  await step(p, mo, 4, tap('Actions for Eating out'), B('Set budget'), { full: true });
  const bu = 'month-and-budgets-set-budgets';
  await step(p, bu, 1, ['/month'], B('Categories and budgets'));
  await step(p, bu, 2, tap('Categories and budgets'), F('Monthly budget for Eating out'));
  await step(p, bu, 3, null, B('Save budgets'));
  const ca = 'month-and-budgets-add-or-remove-a-category';
  await step(p, ca, 1, ['/month'], B('Categories and budgets'));
  await step(p, ca, 2, tap('Categories and budgets') + tap('+ New category'), B('Add category'), { pad: 220 });
  await step(p, ca, 3, tap('Cancel') + tap('Remove a category'), B('Remove Shopping'));
  const mi = 'month-and-budgets-something-is-missing-from-month';
  await step(p, mi, 1, ['/month'], X('Not counted here'));
  await step(p, mi, 2, null, B('Count it from 1 Dec'));
  await step(p, mi, 4, [`${flat}/settings`], BOX('In my month'));
  const sh = 'month-and-budgets-a-share-that-no-longer-matches';
  await step(p, sh, 1, ['/month'], X('Your share of Taxi'));
  await step(p, sh, 2, null, B('Update my share'));
  await step(p, 'month-and-budgets-cash-flow', 1, ['/month'], B('Cash flow'));
  await step(p, 'month-and-budgets-cash-flow', 2, ['/cashflow'], X('You have'), { pad: 190 });
  await step(p, 'month-and-budgets-cash-flow', 3, null, BOX('Six months'));
  await step(p, 'month-and-budgets-insights', 1, ['/month'], B('Insights'));
  await step(p, 'month-and-budgets-insights', 2, ['/analytics'], B('6 months'));
  await step(p, 'month-and-budgets-insights', 3, null, BOX('Spending by month'));

  const cg = 'groups-create-a-group';
  await step(p, cg, 1, ['/groups'], B('Create a group'));
  await step(p, cg, 2, tap('Create a group') + type('Name', 'Our flat'), B('Flatmates'), { pad: 220 });
  await step(p, cg, 3, null, B('Create group'));
  await step(p, 'groups-invite-people', 1, [`${trip}/settings`], BOX('Invite people'));
  await step(p, 'groups-invite-people', 2, null, B('Copy link'));
  await step(p, 'groups-join-a-group', 1, ['/groups'], F('Group code'));
  const se = 'groups-add-a-shared-expense';
  await step(p, se, 1, [trip], B('Add a shared expense'));
  await step(p, se, 2, [`/add?group=${ids.trip}`, type('Amount in rupees', '1500') + tap('Eating out')], F('Amount in rupees'), { pad: 150 });
  await step(p, se, 3, null, F('Who paid'));
  await step(p, se, 4, null, B('Equal'));
  await step(p, se, 5, null, F('Meera'));
  await step(p, se, 6, null, B('Save shared expense'));
  const rr = 'groups-rent-or-a-bill-that-repeats-in-a-group';
  await step(p, rr, 1, [`/add?group=${ids.flat}`, type('Amount in rupees', '15000') + tap('Rent') + `await T.tick('Repeat every month');`], F('Repeat every month'));
  await step(p, rr, 2, null, B('Save shared expense'));
  await step(p, rr, 3, [flat], B('Log December'));
  await step(p, rr, 4, tap('Change, skip or stop Gas'), B('Change the amount, day or split'), { full: true });
  const ip = 'groups-how-i-paid-shared-expenses';
  await step(p, ip, 1, [flat, tap('Dinner')], B('Blue credit card'), { full: true });
  await step(p, ip, 2, [flat, tap('Change, skip or stop Gas')], B('Blue credit card'), { full: true });
  await step(p, ip, 3, ['/settings/cards'], B('Dinner'));
  const su = 'groups-settle-up';
  await step(p, su, 1, [trip], BOX('To settle up'));
  await step(p, su, 2, null, B('Pay by UPI'));
  await step(p, su, 3, [flat], B('Remind on WhatsApp'));
  await step(p, su, 4, tap('Record'), B('Save payment'), { pad: 230 });
  await step(p, 'groups-simplify-repayments', 1, [trip], B('Group settings'));
  await step(p, 'groups-simplify-repayments', 2, [`${trip}/settings`], F('Simplify repayments'));
  await step(p, 'groups-simplify-repayments', 3, [trip], `T.btn('Why this amount?') || ${BOX('To settle up')}`);
  await step(p, 'groups-count-my-share-in-my-budget', 1, [flat], B('Group settings'));
  await step(p, 'groups-count-my-share-in-my-budget', 2, [`${flat}/settings`], F('In my month'));
  await step(p, 'groups-count-my-share-in-my-budget', 3, null, B('Start of this month'));
  await step(p, 'groups-usual-split-flatmates', 1, [`${flat}/settings`], BOX('Usual split'));
  await step(p, 'groups-usual-split-flatmates', 2, tap('Percent'), B('Percent'), { pad: 170 });
  await step(p, 'groups-usual-split-flatmates', 3, null, B('Save'));
  await step(p, 'groups-trip-days-summary-close', 1, [`${trip}/settings`], `T.all('input[type=date]')[0]`);
  await step(p, 'groups-trip-days-summary-close', 2, [trip], X('Trip summary'), { pad: 190 });
  await step(p, 'groups-trip-days-summary-close', 3, [`${trip}/settings`], B('Close the trip'));
  await step(p, 'groups-admins', 1, [`${flat}/settings`], X('People'));
  await step(p, 'groups-admins', 2, null, B('Make admin'));
  await step(p, 'groups-leave-or-remove-someone', 1, [flat], BOX('Balances'));
  await step(p, 'groups-leave-or-remove-someone', 2, [`${flat}/settings`], B('Leave Flat 302'));
  await step(p, 'groups-leave-or-remove-someone', 3, null, B('Remove'));
  await step(p, 'groups-what-changed', 2, [flat, tap('Dinner')], B('Show history'));
  await step(p, 'groups-your-circle', 1, ['/groups'], B('Your Circle'));
  await step(p, 'groups-your-circle', 2, ['/circle'], B('Make my Circle code'));
  await step(p, 'groups-your-circle', 3, null, B('Remove'));

  await step(p, 'cards-before-the-first-card', 1, ['/settings/about'], X('Version'));
  await step(p, 'cards-add-a-debit-card', 1, ['/settings/cards', tap('Add a card') + tap('Debit')], B('Debit'));
  await step(p, 'cards-add-a-debit-card', 2, type('Name', 'Green debit card') + type('The bank account', 'Savings account'), F('The bank account'));
  await step(p, 'cards-add-a-debit-card', 3, null, B('Save'));
  const pc = 'cards-pay-with-a-card';
  await step(p, pc, 1, ['/add', type('Amount in rupees', '800') + tap('Groceries') + tap('Credit card')], B('Credit card'));
  await step(p, pc, 2, null, B('Green credit card'));
  await step(p, pc, 3, null, B('Save payment'));
  await step(p, 'cards-pay-the-bill', 2, [card(ids.blue)], B('Pay the bill'));
  await step(p, 'cards-pay-the-bill', 3, tap('Pay the bill') + 'await T.sleep(500);', B('Save payment'), { pad: 200 });
  const om = 'cards-i-paid-more-than-was-owed';
  await step(p, om, 1, [card(ids.green)], BOX('₹5,000 paid on'));
  await step(p, om, 2, null, B('I paid ahead'));
  await step(p, om, 3, null, F('Give it a category'));
  const bs = 'cards-the-bank-says-something-else';
  await step(p, bs, 1, [card(ids.blue)], B('The bank says something else'));
  await step(p, bs, 2, [card(ids.green), tap('The last statement says something else') + type('The total printed', '3650')], F('The total printed'));
  await step(p, bs, 3, tap('A fee or interest'), B('A fee or interest'));
  await step(p, bs, 4, null, B('Save'));
  const mc = 'cards-main-card-changes-stopping';
  await step(p, mc, 1, ['/settings/cards'], B('Green credit card'));
  await step(p, mc, 2, [card(ids.green)], B('Make it the main card'));
  await step(p, mc, 3, null, B('Change the card'));
  await step(p, mc, 4, null, B('Stop using it'));

  const ci = 'plan-check-in-each-month';
  await step(p, ci, 1, W, B('Check 3 numbers'));
  await step(p, ci, 2, tap('Check 3 numbers') + type('What Mutual funds is worth today', '154000') + tap('No, it is different') + type('What Savings account holds', '112000'), F('What Mutual funds is worth today'), { pad: 190 });
  await step(p, ci, 3, null, `T.btn('Add ₹') || ${B('Leave it out')}`);
  await step(p, ci, 4, null, B('Save check-in'));
  await step(p, 'plan-why-it-moved', 1, W, B('See why it moved this month'));
  await step(p, 'plan-why-it-moved', 2, tap('See why it moved this month'), BOX('Why your net worth moved'));
  await step(p, 'plan-net-worth-history', 1, W, B('See every update'));
  await step(p, 'plan-net-worth-history', 2, ['/networth'], B('6 months'));
  await step(p, 'plan-net-worth-history', 3, tap('Change or delete the update of 20'), B('Change the amount or date'), { full: true });
  const cf = 'plan-count-payments-from-a-day';
  await step(p, cf, 1, W, B('Open Savings account'));
  await step(p, cf, 2, tap('Open Savings account'), X('Counting from'));
  await step(p, cf, 3, `T.btn('Change', 0).click(); await T.sleep(450);` + tap('Pick a date') + type('Day', '2026-12-01') + type('What it held at the start of', '90000'), F('What it held at the start of'), { pad: 170 });
  await step(p, cf, 4, null, `T.all('[role=status]').at(-1)`, { pad: 120 });
  await p.go('/plan', 1200);
  await p.js(tap('Net worth'));
  const go = 'plan-goals';
  await step(p, go, 1, G, B('Add a goal'));
  await step(p, go, 2, tap('Add a goal') + type('Name', 'Emergency fund') + type('Target', '100000'), F('Target'), { pad: 190 });
  await step(p, go, 3, null, F('Count payments in this category'));
  await step(p, go, 4, null, B('Save goal'));
  await step(p, go, 5, G, B('+ Add to this goal'));
  const sg = 'plan-shared-goals';
  await step(p, sg, 1, G, B('New shared goal'));
  await step(p, sg, 2, tap('New shared goal') + type('Goal', 'A gift for Amma'), F('Goal'), { pad: 200 });
  await step(p, sg, 3, null, B('Make shared goal'), { pad: 200 });
  await step(p, sg, 4, G, BOX('New year trip'), { pad: 60 });
  const du = 'plan-due-soon';
  const addDue = `T.all('button').filter((b) => b.textContent.trim() === 'Add').at(-1)`;
  await step(p, du, 1, D, addDue);
  await step(p, du, 2, `${addDue}.click(); await T.sleep(500);` + type('What', 'Renew passport'), B('A payment'), { pad: 220 });
  await step(p, du, 3, null, B('Save'));
  await step(p, du, 4, D, B('Mark done: Bike insurance'));
  await step(p, 'plan-put-due-items-in-your-calendar', 1, D, BOX('Calendar'));
  await step(p, 'plan-put-due-items-in-your-calendar', 2, null, F('Days before the due date'));
  await step(p, 'plan-put-due-items-in-your-calendar', 3, null, `T.all('button').find((b) => /to calendar$/.test(b.textContent.trim()))`);

  const ud = 'udhaar-add-an-entry';
  await step(p, ud, 1, ['/udhaar'], BOX('Add an entry'), { pad: 10 });
  await step(p, ud, 2, null, B('I lent'));
  await step(p, ud, 3, type('Type a name or pick', 'Neha') + `document.activeElement.blur(); ` + type('Amount', '300'), F('Amount'), { pad: 190 });
  await step(p, ud, 4, null, B('Save entry'));
  const us = 'udhaar-share-an-entry';
  await step(p, us, 1, ['/udhaar', `const w = T.field('Type a name or pick'); w.focus(); await T.sleep(300);` + `await T.sleep(200); (T.btn('Meera') || T.btn('ME')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); (T.btn('Meera') || T.btn('ME') || w).click(); await T.sleep(500);` + type('Amount', '300')], `T.field('Share with') || ${X('Share with')}`, { pad: 190 });
  await step(p, us, 2, null, `T.btn('Save and send') || ${B('Save entry')}`);
  await step(p, us, 3, null, `T.btn('Accept') || ${X('Shared · accepted')}`, { pad: 190 });
  await step(p, 'udhaar-settle-or-delete', 1, null, `T.btn('Settled') || ${BOX('Open')}`, { pad: 170 });
  await step(p, 'udhaar-settle-or-delete', 2, null, B('Remind on WhatsApp'), { pad: 170 });

  await step(p, 'bell-and-reminders-use-the-bell', 1, ['/'], B('Notifications'));
  await step(p, 'bell-and-reminders-use-the-bell', 2, ['/notifications'], B('See Month'));
  await step(p, 'bell-and-reminders-use-the-bell', 3, null, BOX('Which notes appear'), { pad: 10 });
  await step(p, 'bell-and-reminders-daily-reminder', 1, null, X('Daily reminder'), { pad: 170 });
  await step(p, 'bell-and-reminders-daily-reminder', 2, null, B('Make the reminder file'));

  const pr = 'settings-profile';
  await step(p, pr, 1, ['/settings/profile'], `T.all('input')[0]`, { pad: 190 });
  await step(p, pr, 2, null, `T.btn('Scan QR') || ${X('Scan QR')}`);
  await step(p, pr, 3, null, B('Save profile'));
  await step(p, 'settings-cloud-sync', 1, ['/settings/account'], X('Synced'));
  await step(p, 'settings-cloud-sync', 2, null, B('Sync now'));
  const pw = 'settings-password-and-where-you-are-signed-in';
  await step(p, pw, 1, ['/settings'], B('Password and sessions'));
  await step(p, pw, 2, ['/settings/password'], B('Change password'), { pad: 190 });
  await step(p, pw, 3, null, B('Sign out everywhere else'), { pad: 170 });
  await step(p, 'settings-app-lock', 1, ['/settings/lock', `T.field('Ask for a PIN').click(); await T.sleep(400);` + type('New PIN', '2468') + type('Same PIN again', '2468')], B('Turn on PIN lock'), { pad: 190 });
  await step(p, 'settings-app-lock', 2, null, `T.all('select')[0]`);
  await step(p, 'settings-appearance-sound-and-language', 1, ['/settings/appearance'], B('Dark'));
  await step(p, 'settings-appearance-sound-and-language', 2, null, F('Play soft sounds'));
  await step(p, 'settings-appearance-sound-and-language', 3, null, B('हिन्दी'));
  await step(p, 'settings-features', 1, ['/settings/features'], F('Net worth'), { pad: 190 });
  await step(p, 'settings-backup', 1, ['/settings/backup'], B('Download backup'));
  await step(p, 'settings-backup', 2, null, `T.btn('Choose a backup file') || ${X('Choose a backup file')}`);
  await step(p, 'settings-sign-out', 1, ['/settings/account'], X('Sign out'));
  await step(p, 'settings-sign-out', 2, null, B('Sign out and keep them here'));
  await step(p, 'settings-erase-everything-on-this-device', 1, ['/settings/backup'], B('Download backup'));
  await step(p, 'settings-erase-everything-on-this-device', 2, ['/settings'], B('Erase everything on this device'));
  await step(p, 'settings-erase-everything-on-this-device', 3, ['/settings/erase', type('Type ERASE', 'ERASE')], B('Erase everything'));
  await step(p, 'settings-about', 1, ['/settings/about'], BOX('Version'), { pad: 60 });

  // last: somebody else adds an expense, so the group says what is new
  await p.go(flat, 1500);
  await p.js(`const k = 'money-log.group-seen-keys'; const s = JSON.parse(localStorage.getItem(k) || '{}'); for (const g of Object.keys(s)) s[g] = s[g].slice(0, Math.max(0, s[g].length - 3)); localStorage.setItem(k, JSON.stringify(s));`);
  await step(p, 'groups-what-changed', 1, [flat], `T.all('[role=status]').find((e) => e.textContent.includes('new since you last opened'))`);
}

// Somebody who has not set anything up yet.
async function kiran(p: Page): Promise<void> {
  await signIn(p, 'kiran');
  const ai = 'plan-add-what-you-own-and-owe';
  await step(p, ai, 1, W, B('Add an item'));
  await step(p, ai, 2, tap('Add an item') + tap('I own it') + tap('Gold') + type('HDFC savings', 'Gold coins'), B('I own it'), { pad: 210 });
  await step(p, ai, 3, type('Value now', '30000'), F('Value now'));
  await step(p, ai, 4, null, B('Save item'));
  const c = 'cards-add-a-credit-card';
  await step(p, c, 1, ['/settings/cards'], B('Add a card'));
  await step(p, c, 2, tap('Add a card') + type('Name', 'Blue credit card'), B('Credit'));
  await step(p, c, 3, type('Statement day', '25') + type('Due day', '15'), F('Statement day'));
  await step(p, c, 4, type('Owed on it today', '12000') + type('Of that', '9000'), F('Owed on it today'), { pad: 150 });
  await step(p, c, 5, tap('Yes'), B('Yes'));
  await step(p, c, 6, null, F('Its line in net worth'));
  await step(p, c, 7, null, B('Save'));
  const s = 'plan-set-up-your-accounts';
  await step(p, s, 1, W, B('Set up accounts'));
  await step(p, s, 2, tap('Set up accounts'), F('Money you receive'), { pad: 190 });
  await step(p, s, 3, null, F('What Savings account holds today'));
  await step(p, s, 4, null, B('Save and work it out'));
}

// Somebody new, on a phone that has never opened it.
async function newcomer(p: Page): Promise<void> {
  await p.go('/settings/account', 2600);
  await p.js(`localStorage.setItem('sop.tour', '1'); localStorage.removeItem('money-log.tour');`);
  await p.go('/', 3200);
  await step(p, 'start-here-install-it-on-a-phone', 4, null, B('English'), { full: true });
  await p.js(`localStorage.setItem('money-log.tour', '99.0.0');`);
  const a = 'start-here-create-an-account-or-sign-in';
  await step(p, a, 1, ['/settings'], B('Cloud sync'));
  await step(p, a, 2, ['/settings/account', tap('Create account')], B('Create account'));
  await step(p, a, 3, type('Email', 'you@example.com') + type('Password', 'a few words in a row') + type('Repeat the password', 'a few words in a row'), `T.all('input[type=password]')[0]`, { pad: 170 });
  await step(p, 'start-here-use-a-second-device', 1, ['/settings/account'], B('Sign in'));
  await step(p, 'settings-forgot-your-password', 1, ['/settings/account'], B('Forgot your password?'));
  await step(p, 'settings-forgot-your-password', 2, type('Email', 'you@example.com') + tap('Forgot your password?'), B('Email me a reset link'));
  await step(p, 'groups-join-a-group', 2, [`/?j=1#join=${ids.invite}`, 'await T.sleep(900);'], B('Create account'), { pad: 190 });
  await step(p, 'groups-invite-people', 3, null, X('You were invited to a group'), { pad: 190 });
}

try {
  const pages = [await browser.page(), await browser.page(), await browser.page()] as const;
  await asha(pages[0]);
  await kiran(pages[1]);
  await newcomer(pages[2]);
  await step(pages[0], 'start-here-create-an-account-or-sign-in', 4, ['/settings/account'], X('Synced'));
  await signIn(pages[1], 'kiran').catch(() => undefined);
  const join = await browser.page();
  await signIn(join, 'kiran');
  await step(join, 'groups-join-a-group', 3, [`/?j=2#join=${ids.invite}`, 'await T.sleep(900);' + type('Your name in this group', 'Kiran')], B('Join'), { pad: 190 });
} finally {
  await browser.close();
  await mock.close();
}

// Each picture under its step. A step that happens outside the app has none.
const html = readFileSync(at('public/sop.html'), 'utf8');
const have = new Set(readdirSync(OUT));
const words = (s: string) => s.replace(/<[^>]+>/g, '').replace(/"/g, '&quot;');
const size = (f: string): [number, number] => { const b = readFileSync(OUT + f); return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]; };
const used = new Set<string>();
const out = html.replace(/<article id="([^"]+)">([\s\S]*?)<\/article>/g, (_, id: string, body: string) => {
  let n = 0;
  const steps = body.replace(/<ol>([\s\S]*?)<\/ol>/g, (_o, list: string) => `<ol>${list.replace(/<li>([\s\S]*?)(?:<img [^>]*>)?<\/li>/g, (_l, t: string) => {
    const file = `${id}-${++n}.webp`;
    if (!have.has(file)) return `<li>${t}</li>`;
    used.add(file);
    const [w, h] = size(file);
    return `<li>${t}<img src="./sop/${file}" width="${w}" height="${h}" loading="lazy" alt="Screenshot: ${words(t)}"></li>`;
  })}</ol>`);
  return `<article id="${id}">${steps}</article>`;
});
writeFileSync(at('public/sop.html'), out);
for (const f of have) if (!used.has(f) && !only) rmSync(OUT + f);
console.log(`${taken} taken, ${used.size} in the guide, ${failed.length} failed`);
for (const f of failed) console.log('  ', f);
process.exit(failed.length > 0 ? 1 : 0);
