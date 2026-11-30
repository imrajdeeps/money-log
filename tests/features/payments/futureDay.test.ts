import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayProblem, latestDay, readBasics, repeatPart } from '../../../src/features/payments/formChecks.ts';
import { upcomingNote } from '../../../src/features/payments/quickLog.ts';
import { budgetEntries, lastMonthWith, makeEntry, summarizeMonth, untilDay } from '../../../src/core/logic.ts';
import type { Entry } from '../../../src/core/logic.ts';
import { groupsNet } from '../../../src/core/worth.ts';
import { groupBalances } from '../../../src/core/groups.ts';
import { cumulativeByDay, projectedMonthEnd } from '../../../src/core/analytics.ts';
import { monthOverview, topCategories } from '../../../src/features/home/dashboard.ts';
import { firstPayments } from '../../../src/core/paymentSort.ts';
import { standOf } from '../../../src/core/recurring.ts';
import type { PlanData } from '../../../src/core/logic.ts';
import type { Settlement } from '../../../src/core/groups.ts';
import { cashFlow, upcomingFlow, upcomingText } from '../../../src/core/income.ts';
import { NO_SETTINGS, aheadText, cashMoves, recordedAhead, settingsField, whyItMoved, workAccounts } from '../../../src/core/accounts.ts';
import type { Goals, WorthItem } from '../../../src/core/goals.ts';

const TODAY = '2026-11-30';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(1);
const RAVI = U(2);
const G = U(3);
let n = 10;
const pay = (date: string, amount = 100, extra: Partial<Entry> = {}): Entry =>
  ({ ...makeEntry({ amount, category: 'Groceries', method: 'UPI', note: '', date }, '2026-11-30T10:00:00.000Z', U(++n)), owner_id: ME, ...extra });

test('an expense, or money received, can be for a later day, up to a year from today', () => {
  assert.deepEqual(readBasics('500', 'Rent', '2026-12-15', TODAY), { amt: 500, date: '2026-12-15' });
  assert.deepEqual(readBasics('500', 'Rent', '2027-11-30', TODAY), { amt: 500, date: '2027-11-30' });
  assert.ok('problem' in readBasics('500', 'Rent', '2027-12-01', TODAY));
  assert.deepEqual(readBasics('500', 'Salary', '2026-12-01', TODAY), { amt: 500, date: '2026-12-01' }, 'money received too (2.3.7)');
  assert.deepEqual(readBasics('500', 'Salary', null, TODAY), { amt: 500, date: TODAY }, 'no date is today');
  assert.deepEqual(readBasics('500', 'Rent', '2026-11-01', TODAY), { amt: 500, date: '2026-11-01' }, 'an earlier day, as before');
});

test('the latest day is a year on (29 February has no next year)', () => {
  assert.equal(latestDay(TODAY), '2027-11-30');
  assert.equal(latestDay('2028-02-29'), '2029-02-28');
  assert.equal(dayProblem('2026-12-15', TODAY), null);
  assert.equal(dayProblem('2026-02-30', TODAY), 'Pick a valid date.');
  assert.equal(dayProblem('', TODAY), 'Pick a valid date.');
  assert.equal(dayProblem('2027-12-01', TODAY), 'The date can be at most a year from today.');
});

test('a private repeat can start in a later month; a shared one is stopped before anything is saved', () => {
  const o = { repeat: true, groupId: '', category: 'Rent', amt: 500, date: '2026-12-15', today: TODAY, method: null, note: '' };
  assert.deepEqual(repeatPart(o), { recur: { category: 'Rent', amount: 500, day: 15, method: null, note: '' } });
  assert.ok('problem' in repeatPart({ ...o, groupId: G }));
  assert.deepEqual(repeatPart({ ...o, groupId: G, repeat: false }), { recur: null }, 'without the repeat a shared expense can be for any later day');
  assert.deepEqual(repeatPart({ ...o, groupId: G, date: '2026-12-28', today: '2026-12-02' }), { recur: null }, 'a later day this month is fine');
});

test('the form says what a later day means, and nothing for today or before', () => {
  assert.equal(upcomingNote(null, TODAY, false), null);
  assert.equal(upcomingNote(TODAY, TODAY, false), null);
  assert.equal(upcomingNote('2026-11-29', TODAY, false), null);
  assert.equal(upcomingNote('2026-12-15', TODAY, false), 'Upcoming: it counts in December 2026 from now on.');
  assert.equal(upcomingNote('2026-12-15', TODAY, true), 'Upcoming: it counts in December 2026, and in what the group owes, from now on.');
});

test('it counts in its own month\'s budget at once, and that month can be opened', () => {
  const list = [pay('2026-11-20', 300), pay('2026-12-15', 500)];
  assert.equal(summarizeMonth(list, null, '2026-11').totalSpent, 300);
  assert.equal(summarizeMonth(list, null, '2026-12').totalSpent, 500);
  assert.equal(lastMonthWith(list, '2026-11'), '2026-12');
  assert.equal(lastMonthWith([list[0]!], '2026-11'), '2026-11');
  assert.equal(lastMonthWith([pay('2027-03-01', 1, { deleted_at: '2026-11-30T10:00:00.000Z' })], '2026-11'), '2026-11', 'a deleted one does not count');
  assert.equal(lastMonthWith([], '2026-11'), '2026-11');
  assert.deepEqual(untilDay(list, TODAY), [list[0]]);
  assert.deepEqual(untilDay([pay(TODAY)], TODAY).length, 1, 'today has happened');
});

test('a shared one counts in the group\'s balances at once, and in net worth only from its day', () => {
  const later = pay('2026-12-15', 1000, { group_id: G, paid_by: ME, shares: { [ME]: 600, [RAVI]: 400 } });
  assert.equal(groupBalances(G, [later], [])[ME], 40000, 'what the group owes');
  assert.equal(groupsNet([{ id: G }], [later], [], ME, TODAY), 0);
  assert.equal(groupsNet([{ id: G }], [later], [], ME, '2026-12-14'), 0);
  assert.equal(groupsNet([{ id: G }], [later], [], ME, '2026-12-15'), 400);
  const past = pay('2026-11-10', 200, { group_id: G, paid_by: RAVI, shares: { [ME]: 100, [RAVI]: 100 } });
  assert.equal(groupsNet([{ id: G }], [past, later], [], ME, TODAY), -100);
  assert.equal(groupsNet([{ id: G }], [past, later], [], null, TODAY), 0);
});

const plan = (month: string): PlanData => ({ v: 1, months: [month], rows: [{ c: 'Groceries', g: 'Spending', p: [5000] }, { c: 'Rent', g: 'Spending', p: [14000] }] });

test('the Overview agrees with itself when an expense is for later this month', () => {
  // last month 6,000 by the 10th and 9,000 in all; this month 6,000 so far and a rent of 14,000 for the 28th
  const all = [pay('2026-11-05', 6000), pay('2026-11-20', 3000), pay('2026-12-05', 6000), pay('2026-12-28', 14000, { category: 'Rent' })];
  const ov = monthOverview(all, ME, plan('2026-12'), plan('2026-11'), '2026-12-10');
  assert.equal(ov.spent, 20000, 'the month holds both');
  assert.equal(ov.upcoming, 14000, 'and says how much of it is for a later day');
  assert.equal(ov.daily.at(-1), 6000);
  assert.equal(ov.change, 0, 'compared with the same days of last month');
  assert.equal(projectedMonthEnd(ov.daily, '2026-12', ov.lastDaily), 9000, 'by last month\'s shape alone');
  assert.equal(projectedMonthEnd(ov.daily, '2026-12', ov.lastDaily, ov.spent), 20000, 'never below what is already recorded');
  const now = topCategories(ov.soFar);
  assert.deepEqual([now.total, now.top[0]!.category], [6000, 'Groceries'], '"so far" leaves the later rent out');
  assert.equal(topCategories(ov.summary).top[0]!.category, 'Rent');
  const none = monthOverview(all.slice(0, 3), ME, plan('2026-12'), plan('2026-11'), '2026-12-10');
  assert.deepEqual([none.upcoming, none.soFar], [0, none.summary], 'nothing upcoming: as before');
});

test('the likely month end is not touched by what it already covers', () => {
  assert.equal(projectedMonthEnd([100, 200, 300], '2026-11', [], 500), 3000);
  assert.equal(projectedMonthEnd([100, 200, 300], '2026-11', [], 4000), 4000);
  assert.equal(projectedMonthEnd([100, 200], '2026-11', [], 4000), null, 'still too early to say');
  const spend = () => 'Spending' as const;
  assert.equal(cumulativeByDay([pay('2026-12-05', 10), pay('2026-12-28', 5)], spend, '2026-12', 31).at(-1), 15);
});

test('the Overview\'s recent payments show two upcoming ones, the nearest, then what has been paid; spare rows take more upcoming ones', () => {
  const later = ['2026-12-01', '2026-12-05', '2026-12-10', '2027-01-01', '2027-02-01'].map((d) => pay(d));
  const past = ['2026-11-30', '2026-11-28', '2026-11-27', '2026-11-26'].map((d) => pay(d));
  const days = (list: Entry[]) => list.map((e) => e.entry_date);
  assert.deepEqual(days(firstPayments([...past, ...later], 'date-desc', ME, TODAY, 5)), ['2026-12-05', '2026-12-01', '2026-11-30', '2026-11-28', '2026-11-27']);
  assert.deepEqual(days(firstPayments(past, 'date-desc', ME, TODAY, 2)), ['2026-11-30', '2026-11-28'], 'nothing upcoming: as before');
  assert.deepEqual(days(firstPayments(later, 'date-desc', ME, TODAY, 1)), ['2026-12-01']);
  assert.deepEqual(days(firstPayments([past[0]!, ...later.slice(0, 4)], 'date-desc', ME, TODAY, 5)), ['2027-01-01', '2026-12-10', '2026-12-05', '2026-12-01', '2026-11-30'], 'one paid: the spare rows take upcoming ones');
  assert.equal(firstPayments(later, 'date-desc', ME, TODAY, 5).length, 5, 'none paid');
  assert.equal(firstPayments([...past, ...later], 'date-desc', ME, TODAY, 0).length, 0);
  assert.deepEqual(days(firstPayments([...past, ...later], 'date-asc', ME, TODAY, 2)), ['2026-11-26', '2026-11-27'], 'another order is the person\'s own choice');
});

test('a repeat set up with an expense for a later month is not "logged" before it', () => {
  assert.equal(standOf({ l: '' }, '2026-12'), 'due');
  assert.equal(standOf({ l: '2026-11' }, '2026-12'), 'due');
  assert.equal(standOf({ l: '2026-12' }, '2026-12'), 'done');
  assert.equal(standOf({ l: '2027-06' }, '2026-12'), 'later');
});

// ---- a payment between two people recorded for a later day (2.3.6)
const paid = (date: string, from = ME, to = RAVI, amount = 400): Settlement =>
  ({ id: U(++n), group_id: G, from_user: from, to_user: to, amount, settle_date: date, created_by: ME, created_at: '2026-11-30T10:00:00.000Z', updated_at: '2026-11-30T10:00:00.000Z', deleted_at: null, dirty: 0 });

test('a payment for a later day counts in the group\'s balances at once, and in net worth only from its day', () => {
  const owed = pay('2026-11-10', 1000, { group_id: G, paid_by: RAVI, shares: { [ME]: 400, [RAVI]: 600 } }); // you owe 400
  const later = paid('2026-12-05');
  assert.equal(groupBalances(G, [owed], [later])[ME] ?? 0, 0, 'settled in the group');
  assert.equal(groupsNet([{ id: G }], [owed], [later], ME, TODAY), -400, 'still owed: no money has moved');
  assert.equal(groupsNet([{ id: G }], [owed], [later], ME, '2026-12-04'), -400);
  assert.equal(groupsNet([{ id: G }], [owed], [later], ME, '2026-12-05'), 0);
  assert.equal(groupsNet([{ id: G }], [owed], [paid(TODAY)], ME, TODAY), 0, 'today has happened');
  assert.equal(groupsNet([{ id: G }], [owed], [later, paid('2026-11-30', ME, RAVI, 100)], ME, TODAY), -300);
  assert.equal(groupsNet([{ id: G }], [pay('2026-11-10', 1000, { group_id: G, paid_by: ME, shares: { [ME]: 600, [RAVI]: 400 } })], [paid('2026-12-05', RAVI, ME)], ME, TODAY), 400, 'one you will receive: still owed to you');
});

test('net worth as a whole does not move when it is recorded, nor on its day: the bank and the group line change together', () => {
  const bank = U(900);
  const items: Goals = { [bank]: { id: bank, k: 'w', n: 'Bank', s: 'a', c: 'liquid', a: 10000, d: '2026-11-01', p: null, pd: '', e: 0, r: 0, x: 0, t: '2026-11-01T10:00:00.000Z', w: settingsField({ ...NO_SETTINGS, pay: ['UPI'], inc: true }) } satisfies WorthItem };
  const owed = pay('2026-11-10', 1000, { group_id: G, paid_by: RAVI, shares: { [ME]: 400, [RAVI]: 600 }, owner_id: RAVI });
  const total = (st: Settlement[], day: string) => workAccounts(items, [owed], ME, day, cashMoves(st, items, ME))[bank]!.value + groupsNet([{ id: G }], [owed], st, ME, day);
  for (const day of [TODAY, '2026-12-04', '2026-12-05', '2026-12-31']) {
    assert.equal(total([], day), 9600, 'before');
    assert.equal(total([paid('2026-12-05')], day), 9600, `paying, on ${day}`);
    assert.equal(total([paid('2026-12-05', RAVI, ME)], day), 9600, `receiving, on ${day}`);
  }
  assert.equal(workAccounts(items, [owed], ME, '2026-12-04', cashMoves([paid('2026-12-05')], items, ME))[bank]!.value, 10000);
  assert.equal(workAccounts(items, [owed], ME, '2026-12-05', cashMoves([paid('2026-12-05')], items, ME))[bank]!.value, 9600);
});

// ---- money received for a later day (2.3.7)
test('a salary for a later day: in its month\'s cash flow at once, in no total of spending, in the bank from its day', () => {
  const salary = pay('2026-12-01', 50000, { kind: 'in', category: 'Salary', method: null });
  const groupOf = () => 'Spending' as const;
  assert.equal(cashFlow([salary], ME, groupOf, '2026-11').income, 0);
  assert.deepEqual([cashFlow([salary], ME, groupOf, '2026-12').income, cashFlow([salary], ME, groupOf, '2026-12').out], [50000, 0]);
  assert.equal(summarizeMonth(budgetEntries([salary], ME), null, '2026-12').totalSpent, 0);
  assert.equal(lastMonthWith(budgetEntries([salary], ME), '2026-11'), '2026-11', 'the Month page is about spending');
  const bank = U(901);
  const items: Goals = { [bank]: { id: bank, k: 'w', n: 'Bank', s: 'a', c: 'liquid', a: 10000, d: '2026-11-01', p: null, pd: '', e: 0, r: 0, x: 0, t: '2026-11-01T10:00:00.000Z', w: settingsField({ ...NO_SETTINGS, pay: ['UPI'], inc: true }) } satisfies WorthItem };
  const at = (day: string) => workAccounts(items, [salary], ME, day)[bank]!.value;
  assert.deepEqual([at(TODAY), at('2026-12-01')], [10000, 60000]);
  assert.equal(whyItMoved(items, [salary], ME, 0, '2026-10-31', TODAY).came, 0, 'not saved before it comes');
  assert.equal(whyItMoved(items, [salary], ME, 0, '2026-11-30', '2026-12-01').came, 50000);
});

test('the cash flow says what of it is still to come, this month and later', () => {
  const inc = (date: string, amount: number, over: Partial<Entry> = {}) => pay(date, amount, { kind: 'in', category: 'Salary', method: null, ...over });
  const D = '2026-12-10';
  const groupOf = (c: string) => (c === 'SIP' ? 'Saving' as const : 'Spending' as const);
  const list = [inc('2026-12-01', 1), inc(D, 2), inc('2026-12-11', 100), inc('2026-12-31', 50), inc('2027-01-01', 700), inc('2027-03-01', 70), pay('2026-12-09', 3), pay('2026-12-20', 40), pay('2027-01-05', 9), pay('2026-12-21', 5000, { category: 'SIP' }), pay('2026-12-22', 9000, { owner_id: RAVI }), inc('2026-12-22', 9000, { owner_id: RAVI }), inc('2026-12-25', 999, { deleted_at: '2026-11-30T10:00:00.000Z' })];
  assert.deepEqual(upcomingFlow(list, ME, groupOf, D), { in: 150, out: 40, laterIn: 770 });
  assert.deepEqual(upcomingFlow([], ME, groupOf, D), { in: 0, out: 0, laterIn: 0 });
  assert.equal(upcomingText({ in: 0, out: 0, laterIn: 0 }), null);
  assert.equal(upcomingText({ in: 150, out: 40, laterIn: 770 }), '₹150 of what came in and ₹40 of what went out is upcoming. ₹770 to come in is recorded for later months.');
  assert.equal(upcomingText({ in: 150, out: 0, laterIn: 0 }), '₹150 of what came in is upcoming.');
  assert.equal(upcomingText({ in: 0, out: 40, laterIn: 0 }), '₹40 of what went out is upcoming.');
  assert.equal(upcomingText({ in: 0, out: 0, laterIn: 770 }), '₹770 to come in is recorded for later months.');
});

test('the check-in names what is dated today, was recorded before today, and is really in an account\'s figure; each once', () => {
  const D = '2026-12-01';
  const early = { created_at: '2026-11-29T10:00:00.000Z' };
  const today = { created_at: '2026-12-01T12:00:00.000Z' };
  const acc = (id: string, over: object, w: object): WorthItem => ({ id, k: 'w', n: 'A', s: 'a', c: 'liquid', a: 10000, d: '2026-11-01', p: null, pd: '', e: 0, r: 0, x: 0, t: T9, w: settingsField({ ...NO_SETTINGS, ...w }), ...over });
  const [bank, fund] = [U(910), U(911)];
  const items: Goals = { [bank]: acc(bank, {}, { pay: ['UPI'], inc: true }), [fund]: acc(fund, { c: 'invest' }, { cat: ['SIP'] }) };
  const salary = pay(D, 50000, { kind: 'in', category: 'Salary', method: null, ...early });
  const rent = pay(D, 1000, { group_id: G, paid_by: ME, shares: { [ME]: 600, [RAVI]: 400 }, note: 'Rent · flat', ...early });
  const sip = pay(D, 11, { category: 'SIP', ...early }); // out of one account, into the other: named once
  const list = [salary, rent, sip, pay(D, 5, today), pay('2026-11-30', 6, early), pay('2026-12-02', 7, early), pay(D, 8, { ...early, deleted_at: T9 }), pay(D, 9, { ...early, group_id: G, paid_by: RAVI, shares: { [ME]: 9 } }), pay(D, 10, { ...early, share_of: U(5) }), pay(D, 900, { ...early, method: 'Card' })];
  const st = [{ ...paid(D), ...early }, { ...paid(D, RAVI, ME, 70), ...early }, { ...paid('2026-12-02'), ...early }, { ...paid(D, ME, RAVI, 1), ...today }, { ...paid(D, RAVI, U(7), 2), ...early }, { ...paid(D, ME, RAVI, 3), ...early, deleted_at: T9 }];
  const worked = (g: Goals) => workAccounts(g, list, ME, D, cashMoves(st, g, ME));
  const names = (g: Goals, only?: string) => recordedAhead(only ? [worked(g)[only]!] : Object.values(worked(g)), list, st, ME, D).map((a) => `${a.label} ${a.amount}`);
  assert.deepEqual(names(items), ['Salary 50000', 'Rent 1000', 'SIP 11', 'You paid back 400', 'Paid back to you 70'], 'the card payment has no account');
  assert.deepEqual(names(items, fund), ['SIP 11'], 'one account: only its own');
  assert.deepEqual(names({ [bank]: acc(bank, {}, { pay: ['Cash'] }) }), ['You paid back 400', 'Paid back to you 70'], 'no account for the salary or UPI');
  assert.deepEqual(names({ [bank]: acc(bank, { d: D }, { pay: ['UPI'], inc: true, at: '2026-12-01T11:00:00.000Z' }) }), [], 'confirmed today: nothing recorded earlier is counted any more');
  assert.equal(aheadText([]), null);
  assert.equal(aheadText([{ label: 'Salary', amount: 50000 }, { label: 'Rent', amount: 1000 }]), 'Already counted, dated today: Salary ₹50,000, Rent ₹1,000. If it has not happened yet, check in after it has.');
});
const T9 = '2026-11-30T10:00:00.000Z';
