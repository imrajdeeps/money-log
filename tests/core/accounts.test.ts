import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_SETTINGS, applyCheckIn, cashMoves, changeAccount, correctAccount, editItem, formFigure, dayBeforeMonth, startAccounts, checkInAsks, interestOn, isWorkedOut, lastCheckIn, marketUnchecked, setSettings, settingsField, settingsOf, whyItMoved, workAccounts, workedForYou } from '../../src/core/accounts.ts';
import type { AccountSettings } from '../../src/core/accounts.ts';
import { addNetUpdate } from '../../src/core/goals.ts';
import type { Goals, WorthItem } from '../../src/core/goals.ts';
import type { Settlement } from '../../src/core/groups.ts';
import { recordWorked } from '../../src/core/worth.ts';
import { buildNotices } from '../../src/core/notifications.ts';
import { cleanGoals } from '../../src/core/goals.ts';
import { netUpdates } from '../../src/core/goals.ts';
import { checkInDay, chosenFeatures, setCheckInDay, setFeature } from '../../src/core/features.ts';
import { makeEntry } from '../../src/core/logic.ts';
import type { Entry, NewEntryInput } from '../../src/core/logic.ts';
import { worthSummary } from '../../src/core/worth.ts';
import { whyShares } from '../../src/features/plan/accountText.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(900);
const RAVI = U(901);
const T = '2026-11-01T10:00:00.000Z';
const NOW = '2026-12-01T10:00:00.000Z';
const TODAY = '2026-12-01';
const BANK = U(1); const CARD = U(2); const MF = U(3); const FD = U(4); const LOAN = U(5);

const item = (id: string, n: string, s: 'a' | 'd', c: string, a: number, w?: Partial<AccountSettings>): WorthItem => ({
  id, k: 'w', n, s, c, a, d: '2026-11-01', p: null, pd: '', e: c === 'loan' ? 4000 : 0, r: c === 'loan' ? 12 : 0, x: 0, t: T,
  ...(w ? { w: settingsField({ ...NO_SETTINGS, ...w }) } : {}),
});
const goals = (): Goals => ({
  [BANK]: item(BANK, 'HDFC savings', 'a', 'liquid', 80000, { pay: ['UPI'], inc: true }),
  [CARD]: item(CARD, 'HDFC credit card', 'd', 'card', 0, { pay: ['Card'], cat: ['Credit card bill'] }),
  [MF]: item(MF, 'Mutual funds', 'a', 'invest', 200000, { mk: true, cat: ['SIP'] }),
  [FD]: item(FD, 'FD', 'a', 'invest', 100000, { ir: 7 }),
  [LOAN]: item(LOAN, 'TV loan', 'd', 'loan', 20000),
});
let n = 0;
const pay = (over: Partial<NewEntryInput> & { date: string }, extra: Partial<Entry> = {}): Entry =>
  ({ ...makeEntry({ amount: 100, category: 'Groceries', method: 'UPI', note: '', ...over }, T, U(500 + ++n)), owner_id: ME, ...extra });
const entries = (): Entry[] => [
  pay({ amount: 140000, category: 'Salary', method: null, kind: 'in', date: '2026-11-02' }),
  pay({ amount: 5000, category: 'Groceries', date: '2026-11-03' }),
  pay({ amount: 12000, category: 'Shopping', method: 'Card', date: '2026-11-04' }),
  pay({ amount: 10000, category: 'Credit card bill', date: '2026-11-20' }),
  pay({ amount: 5000, category: 'SIP', date: '2026-11-10' }),
  pay({ amount: 18000, category: 'Rent', date: '2026-11-05', group: { group_id: U(800), paid_by: ME, shares: { [ME]: 10000, [RAVI]: 8000 } } }),
  pay({ amount: 800, category: 'Bills', date: '2026-11-06', group: { group_id: U(800), paid_by: RAVI, shares: { [ME]: 400, [RAVI]: 400 } } }, { owner_id: RAVI }),
  pay({ amount: 400, category: 'Bills', date: '2026-11-06' }, { share_of: U(999) }), // my share recorded privately: no money moved
  pay({ amount: 999, category: 'Groceries', date: '2026-11-07' }, { deleted_at: T }),
  pay({ amount: 777, category: 'Groceries', date: '2026-11-01' }), // the day the figure was confirmed: already in it
  pay({ amount: 555, category: 'Groceries', date: '2026-12-02' }), // tomorrow
];

test('settings are read safely: malformed or missing means kept by hand; interest and market values are for things owned', () => {
  const g = goals();
  assert.deepEqual(settingsOf(g[BANK] as WorthItem), { pay: ['UPI'], inc: true, cat: [], ir: 0, mk: false, at: null, ck: null, sc: null, fx: [] });
  assert.equal(settingsOf(g[LOAN] as WorthItem), null);
  assert.equal(settingsOf({ ...(g[BANK] as WorthItem), w: { pay: ['UPI'] } }), null, 'not switched on');
  assert.deepEqual(settingsOf({ ...(g[BANK] as WorthItem), w: { on: 1, pay: ['UPI', 'Crypto', 'UPI'], cat: [' SIP ', 7], ir: 'x', at: 'later', ck: '2026-02-30' } }), { pay: ['UPI'], inc: false, cat: ['SIP'], ir: 0, mk: false, at: null, ck: null, sc: null, fx: [] });
  const fx = (v: unknown) => settingsOf({ ...(g[BANK] as WorthItem), w: { on: 1, fx: v } })!.fx;
  assert.deepEqual(fx([{ d: '2026-12-02', a: 28700 }, { d: '2026-02-30', a: 1 }, { d: '2026-12-02', a: 1.001 }, 'x', null]), [{ d: '2026-12-02', a: 28700 }], 'a start date changed by hand: only well-formed ones');
  assert.equal(fx(Array.from({ length: 9 }, (_, i) => ({ d: '2026-12-02', a: i }))).length, 6, 'the latest six');
  assert.deepEqual(settingsOf({ ...(g[CARD] as WorthItem), w: { on: 1, ir: 30, mk: 1, inc: 1 } }), { pay: [], inc: false, cat: [], ir: 0, mk: false, at: null, ck: null, sc: null, fx: [] });
  assert.ok(isWorkedOut(g));
  assert.equal(isWorkedOut({ [LOAN]: g[LOAN]! }), false);
});

test('each account is worked out from the payments since its day: money received, spending, a card, moves between accounts, interest', () => {
  const w = workAccounts(goals(), entries(), ME, TODAY);
  // 80,000 + salary 1,40,000 − groceries 5,000 − card bill 10,000 − SIP 5,000 − rent 18,000 (all of it: Ravi's share is in the group line)
  assert.equal(w[BANK]!.value, 182000);
  assert.equal(w[BANK]!.inflow, 140000);
  assert.equal(w[BANK]!.outflow, 38000);
  assert.equal(w[BANK]!.flows.length, 5);
  assert.equal(w[CARD]!.value, 2000, 'spent 12,000 on the card, paid 10,000 of it');
  assert.equal(w[MF]!.value, 205000, 'the SIP went in');
  assert.equal(w[FD]!.interest, 583.33, 'one month at 7% a year');
  assert.equal(w[FD]!.value, 100583.33);
  assert.equal(w[LOAN], undefined, 'kept by hand');
  assert.deepEqual(w[MF]!.flows.map((f) => [f.kind, f.amount]), [['moved-in', 5000]]);
  // the summary uses the worked figures; the loan keeps its estimate
  const sum = worthSummary(goals(), TODAY, [{ key: 'groups', label: '', amount: 7600 }], w);
  assert.equal(sum.assets, 182000 + 205000 + 100583.33 + 7600);
});

test('a payment with no way of paying comes from the UPI account (never a card); one by a way of paying not tracked moves nothing', () => {
  const g = goals();
  const w = workAccounts(g, [pay({ amount: 300, category: 'Groceries', method: 'Other', date: '2026-11-08' }), pay({ amount: 50, method: null, date: '2026-11-09' }), pay({ amount: 70, method: 'Cash', date: '2026-11-09' })], ME, TODAY);
  assert.equal(w[BANK]!.value, 80000 - 350, 'Other and none from the UPI account; cash is not tracked');
  const cardOnly = setSettings(g, BANK, null, NOW);
  const w2 = workAccounts(cardOnly, [pay({ amount: 2000, method: null, date: '2026-11-08' })], ME, TODAY);
  assert.equal(w2[CARD]!.value, 0, 'with the bank kept by hand, a payment with no way of paying does not land on the card');
  const same = setSettings(g, BANK, { ...settingsOf(g[BANK] as WorthItem)!, cat: ['Groceries'] }, NOW);
  assert.equal(workAccounts(same, [pay({ amount: 300, category: 'Groceries', date: '2026-11-08' })], ME, TODAY)[BANK]!.value, 80000);
});

test('a way of paying, and money received, belong to one account: giving them to another takes them away', () => {
  const g = setSettings(goals(), FD, { ...NO_SETTINGS, pay: ['UPI'], inc: true, ir: 7 }, NOW);
  assert.deepEqual(settingsOf(g[BANK] as WorthItem), { pay: [], inc: false, cat: [], ir: 0, mk: false, at: null, ck: null, sc: null, fx: [] });
  assert.deepEqual(settingsOf(g[FD] as WorthItem)!.pay, ['UPI']);
  assert.ok((g[BANK] as WorthItem).t > T, 'the account that lost them is changed too, so it syncs');
  const off = setSettings(g, FD, null, NOW);
  assert.equal(settingsOf(off[FD] as WorthItem), null);
  assert.ok(!('w' in off[FD]!));
});

test('interest is estimated monthly on the confirmed figure, for whole months only', () => {
  assert.equal(interestOn(100000, 12, '2026-01-15', '2026-02-14'), 0);
  assert.equal(interestOn(100000, 12, '2026-01-15', '2026-02-15'), 1000);
  assert.equal(interestOn(100000, 12, '2026-01-15', '2027-01-15'), 12682.5);
  assert.equal(interestOn(0, 12, '2026-01-15', '2027-01-15'), 0);
});

test('the check-in asks market values, then bank balances, then what is kept by hand; the rest is worked out for you', () => {
  const g = goals();
  const w = workAccounts(g, entries(), ME, TODAY);
  assert.deepEqual(checkInAsks(g, w, TODAY).map((a) => [a.kind, a.name, a.expected]), [['market', 'Mutual funds', 205000], ['bank', 'HDFC savings', 182000], ['kept', 'TV loan', 20000 - (4000 - 200)]]);
  assert.equal(checkInAsks(g, w, TODAY)[0]!.put, 5000, 'what was put in since');
  assert.deepEqual(workedForYou(g, w, TODAY).map((x) => [x.name, x.value]).sort(), [['FD', 100583.33], ['HDFC credit card', 2000]]);
});

test('saving a check-in confirms the accounts answered at today\'s figure; the rest keep counting from their own day', () => {
  const g = goals();
  const w = workAccounts(g, entries(), ME, TODAY);
  const after = applyCheckIn(g, { [MF]: 212000, [BANK]: 179000 }, w, TODAY, NOW);
  const mf = after[MF] as WorthItem;
  assert.deepEqual([mf.a, mf.d, mf.p, mf.pd], [212000, TODAY, 205000, '2026-11-01']);
  assert.equal(settingsOf(mf)!.at, NOW, 'the moment it was confirmed');
  assert.deepEqual([(after[BANK] as WorthItem).a, (after[BANK] as WorthItem).p], [179000, 182000]);
  assert.equal(after[CARD], g[CARD], 'worked out for you, not confirmed: a payment logged later with an earlier date still counts');
  assert.equal(after[LOAN], g[LOAN], 'not answered: kept as it was');
  const again = workAccounts(after, entries(), ME, TODAY);
  assert.deepEqual([again[BANK]!.value, again[CARD]!.value, again[MF]!.value], [179000, 2000, 212000]);
  assert.equal(lastCheckIn(after, again, TODAY), '2026-11-01', 'the loan was not answered: the check-in is not done in full');
  assert.equal(lastCheckIn(applyCheckIn(after, { [LOAN]: 16000 }, again, TODAY, NOW), again, TODAY), TODAY);
});

test('a check-in never stores a figure below zero (other devices would drop the item); a second one in a month adds up the market\'s moves', () => {
  const g = goals();
  const overspent = workAccounts(g, [pay({ amount: 90000, date: '2026-11-05' })], ME, TODAY);
  const after = applyCheckIn(g, { [BANK]: 0 }, overspent, TODAY, NOW);
  assert.deepEqual([(after[BANK] as WorthItem).a, (after[BANK] as WorthItem).p], [0, null]);
  const w = workAccounts(g, entries(), ME, '2026-11-15');
  const first = applyCheckIn(g, { [MF]: 210000 }, w, '2026-11-15', NOW); // expected 2,05,000: the market +5,000
  const w2 = workAccounts(first, [...entries(), pay({ amount: 1000, category: 'SIP', date: '2026-11-20' })], ME, '2026-11-28');
  const second = applyCheckIn(first, { [MF]: 216000 }, w2, '2026-11-28', NOW); // expected 2,11,000: the market +5,000 more
  const mf = second[MF] as WorthItem;
  assert.equal(mf.a - (mf.p as number), 10000, 'both surprises');
  assert.equal(whyItMoved(second, entries(), ME, 0, '2026-10-31', '2026-11-28').markets, 10000);
});

test('a payment logged later on the day a figure was confirmed still counts; one made before it does not', () => {
  const g = applyCheckIn(goals(), { [BANK]: 100000 }, workAccounts(goals(), [], ME, TODAY), TODAY, '2026-12-01T09:00:00.000Z');
  const later = { ...pay({ amount: 500, date: TODAY }), created_at: '2026-12-01T12:00:00.000Z' };
  const earlier = { ...pay({ amount: 700, date: TODAY }), created_at: '2026-12-01T08:00:00.000Z' };
  assert.equal(workAccounts(g, [later, earlier], ME, TODAY)[BANK]!.value, 99500);
});

test('settle-ups and Udhaar move the bank (the group and Udhaar lines move the other way, so net worth stays)', () => {
  const settled: Settlement[] = [
    { id: U(600), group_id: U(800), from_user: RAVI, to_user: ME, amount: 2000, settle_date: '2026-11-25', created_by: RAVI, created_at: T, updated_at: T, deleted_at: null, dirty: 0 },
    { id: U(601), group_id: U(800), from_user: ME, to_user: RAVI, amount: 300, settle_date: '2026-11-26', created_by: ME, created_at: T, updated_at: T, deleted_at: null, dirty: 0 },
  ];
  const lent: Goals = { ...goals(), [U(610)]: { id: U(610), k: 'u', n: 'Asha', a: 10000, w: 'gave', d: '2026-11-10', m: '', s: 0, x: 0, t: T }, [U(611)]: { id: U(611), k: 'u', n: 'Dev', a: 1000, w: 'took', d: '2026-11-11', m: '', s: 1, x: 0, t: '2026-11-20T10:00:00.000Z' } };
  const cash = cashMoves(settled, lent, ME);
  assert.deepEqual(cash.map((c) => c.amount), [2000, -300, -10000, 1000, -1000]);
  assert.equal(workAccounts(lent, [], ME, TODAY, cash)[BANK]!.value, 80000 + 2000 - 300 - 10000 + 1000 - 1000);
});

test('changing what moves an account starts from today: payments already counted stay where they were', () => {
  const g = goals();
  const before = workAccounts(g, entries(), ME, TODAY);
  const moved = changeAccount(g, FD, { ...NO_SETTINGS, pay: ['UPI'], ir: 7 }, before, TODAY, NOW);
  const after = workAccounts(moved, entries(), ME, TODAY);
  assert.deepEqual([after[BANK]!.value, after[FD]!.value], [before[BANK]!.value, before[FD]!.value], 'nothing re-routed into the past');
  assert.deepEqual(settingsOf(moved[FD] as WorthItem)!.pay, ['UPI']);
  const kept = changeAccount(g, CARD, null, before, TODAY, NOW);
  assert.deepEqual([(kept[CARD] as WorthItem).a, settingsOf(kept[CARD] as WorthItem)], [2000, null], 'kept by hand again at its worked-out figure');
});

test('why it moved: what was saved, markets, interest, the rest, and money moved between your own accounts', () => {
  let g = goals();
  const h = addNetUpdate(g, 350000, '2026-11-01', TODAY, T, U(700));
  assert.ok(h.ok);
  g = h.items;
  const w = workAccounts(g, entries(), ME, TODAY);
  const after = applyCheckIn(g, { [MF]: 212000 }, w, TODAY, NOW);
  const why = whyItMoved(after, entries(), ME, 438300, '2026-11-01', TODAY);
  assert.equal(why.came, 140000);
  assert.equal(why.saved, 140000 - (5000 + 12000 + 10000 + 400), 'groceries, the card shopping, my share of the rent and of Ravi\'s Wi-Fi; the card bill and the SIP only moved money');
  assert.equal(why.interest, 583.33, 'the FD\'s month of interest');
  assert.equal(why.markets, 7000);
  assert.equal(why.start, 350000);
  assert.equal(why.change, 88300);
  assert.equal(why.other, round(88300 - 112600 - 7000 - why.interest));
  assert.deepEqual(why.moved, [{ name: 'HDFC credit card', amount: 10000 }, { name: 'Mutual funds', amount: 5000 }]);
  assert.ok(why.kept !== null && Math.abs(why.kept - 112600 / 140000) < 1e-9);
});
const round = (x: number) => Math.round(x * 100) / 100;

test('the check-in day is kept with the features: the 1st by default, 1 to 28, and switching a part keeps it', () => {
  assert.equal(checkInDay({}), 1);
  const g = setCheckInDay({}, 15, NOW);
  assert.equal(checkInDay(g), 15);
  assert.deepEqual([...chosenFeatures(g)].sort(), ['due', 'goals', 'insights', 'udhaar'], 'the defaults stay as they were (goals and due: on unless off, 2.5)');
  assert.equal(setCheckInDay(g, 29, NOW), g);
  assert.equal(setCheckInDay(g, 15, NOW), g);
  const on = setFeature(g, 'plan', true, '2026-12-02T10:00:00.000Z');
  assert.equal(checkInDay(on), 15);
  assert.equal(checkInDay(setCheckInDay(on, 3, '2026-12-03T10:00:00.000Z')), 3);
});

test('"this month" starts after the last day of the month before', () => {
  assert.equal(dayBeforeMonth('2026-12-15'), '2026-11-30');
  assert.equal(dayBeforeMonth('2026-03-01'), '2026-02-28');
  assert.equal(dayBeforeMonth('2028-03-10'), '2028-02-29');
  assert.equal(dayBeforeMonth('2027-01-05'), '2026-12-31');
});

test('the set-up is a fresh start: today\'s figures, and no earlier figure that would show as a move of the market', () => {
  const g = startAccounts(goals(), { [MF]: 210000, [BANK]: 150000, [LOAN]: -1 }, TODAY, NOW);
  const mf = g[MF] as WorthItem;
  assert.deepEqual([mf.a, mf.d, mf.p, mf.pd], [210000, TODAY, null, '']);
  assert.equal((g[BANK] as WorthItem).a, 150000);
  assert.deepEqual(g[LOAN], goals()[LOAN], 'an invalid figure leaves the item as it was');
  assert.equal(whyItMoved(g, entries(), ME, 400000, '2026-11-30', TODAY).markets, 0);
});

test('the worked-out figure is kept in the history at most once a week, and a check-in that day is updated, never pushed aside', () => {
  let g: Goals = {};
  g = recordWorked(g, 100, '2026-12-01', NOW);
  g = recordWorked(g, 110, '2026-12-03', NOW);
  assert.deepEqual(netUpdates(g).map((u) => [u.d, u.a, u.s]), [['2026-12-03', 110, 'w']], 'moved forward within the week');
  g = recordWorked(g, 120, '2026-12-10', NOW);
  assert.deepEqual(netUpdates(g).map((u) => [u.d, u.a]), [['2026-12-10', 120], ['2026-12-03', 110]], 'a new point a week on');
  const h = addNetUpdate(g, 130, '2026-12-11', '2026-12-11', NOW, U(720), 'c');
  assert.ok(h.ok);
  const same = recordWorked(h.items, 135, '2026-12-11', NOW);
  assert.deepEqual(netUpdates(same).slice(0, 1).map((u) => [u.d, u.a, u.s]), [['2026-12-11', 135, 'c']], 'today\'s check-in is updated in place');
  assert.equal(recordWorked(same, 135, '2026-12-11', NOW), same, 'nothing to change');
});

test('used every day, the history keeps a point a week and each month\'s last figure, so the next month is measured from it', () => {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  let g: Goals = {};
  let v = 400000;
  for (let t = Date.UTC(2026, 10, 28); t <= Date.UTC(2027, 0, 5); t += 86_400_000) {
    v += 1000;
    g = recordWorked(g, v, day(t), `${day(t)}T10:00:00.000Z`);
    if (day(t) === '2026-12-05' || day(t) === '2027-01-05') {
      const why = whyItMoved(g, [], ME, v, dayBeforeMonth(day(t)), day(t));
      assert.equal(why.change, 5000, `five days of 1,000 by ${day(t)}`);
    }
  }
  assert.deepEqual(netUpdates(g).map((u) => u.d), ['2027-01-05', '2026-12-31', '2026-12-28', '2026-12-21', '2026-12-14', '2026-12-07', '2026-11-30', '2026-11-28']);
  // a check-in, or a figure typed, is never moved: a worked-out point comes beside it
  for (const src of ['c', undefined] as const) {
    const h = addNetUpdate({}, 500, '2026-12-01', '2026-12-01', NOW, U(721), src);
    assert.ok(h.ok);
    assert.deepEqual(netUpdates(recordWorked(h.items, 510, '2026-12-02', NOW)).map((u) => [u.d, u.a]), [['2026-12-02', 510], ['2026-12-01', 500]]);
  }
  // the same week of the same month a year on is another week
  const year = recordWorked(recordWorked({}, 1, '2026-12-02', NOW), 2, '2027-12-02', NOW);
  assert.deepEqual(netUpdates(year).map((u) => u.d), ['2027-12-02', '2026-12-02']);
  // a point dated ahead (the clock was wrong once) comes back to today instead of adding a point every day
  let ahead = recordWorked({}, 1, '2027-06-15', NOW);
  for (const d of ['2026-12-01', '2026-12-09', '2026-12-10']) ahead = recordWorked(ahead, 2, d, NOW);
  assert.deepEqual(netUpdates(ahead).map((u) => u.d), ['2026-12-10', '2026-12-01']);
  // not opened for weeks: the point of the week it was last open in stays where it is
  const later = recordWorked(g, v + 1, '2027-03-02', NOW);
  assert.deepEqual(netUpdates(later).slice(0, 2).map((u) => u.d), ['2027-03-02', '2027-01-05']);
});

test('a market value is unchecked until a check-in this month, the month it was set up included; other accounts never are', () => {
  const NOV = '2026-11-30'; // the day before the month
  const started = startAccounts(goals(), { [MF]: 210000, [BANK]: 150000 }, TODAY, NOW);
  assert.equal(marketUnchecked(started, NOV), true, 'set up this month: how far it moved is not known yet');
  assert.equal(marketUnchecked(goals(), NOV), true, 'last given in an earlier month');
  const checked = applyCheckIn(started, { [MF]: 212000 }, workAccounts(started, [], ME, '2026-12-10'), '2026-12-10', '2026-12-10T10:00:00.000Z');
  assert.equal(marketUnchecked(checked, NOV), false);
  const same = applyCheckIn(started, { [MF]: 210000 }, workAccounts(started, [], ME, '2026-12-10'), '2026-12-10', '2026-12-10T10:00:00.000Z');
  assert.equal(marketUnchecked(same, NOV), false, 'checked and found unchanged is checked');
  assert.equal(marketUnchecked(checked, '2026-12-31'), true, 'a new month starts unchecked');
  const { [MF]: _mf, ...noMarket } = goals();
  assert.equal(marketUnchecked(noMarket, NOV), false, 'a bank, a card or a deposit is not asked');
  assert.equal(marketUnchecked({ ...noMarket, [MF]: { ...(goals()[MF] as WorthItem), x: 1 } }, NOV), false, 'a removed one');
  assert.equal(marketUnchecked({}, NOV), false);
});

test('confirming accounts by changing one is not a market move: an earlier figure is dropped, this month\'s check-in is kept', () => {
  const from = '2026-11-30';
  const change = (g: Goals, day: string, e: Entry[] = []) => changeAccount(g, BANK, { ...NO_SETTINGS, pay: ['UPI', 'Cash'], inc: true }, workAccounts(g, e, ME, day), day, `${day}T10:00:00.000Z`);
  const markets = (g: Goals, day: string, e: Entry[] = []) => whyItMoved(g, e, ME, 0, from, day).markets;
  // checked in on 20 November at 10,000 more than expected; only the bank's settings change in December
  const nov = applyCheckIn(goals(), { [MF]: 210000 }, workAccounts(goals(), [], ME, '2026-11-20'), '2026-11-20', '2026-11-20T10:00:00.000Z');
  const dec = change(nov, '2026-12-05');
  assert.equal((dec[MF] as WorthItem).d, '2026-12-05');
  assert.equal(markets(dec, '2026-12-05'), 0, 'November\'s move is not December\'s');
  assert.equal(marketUnchecked(dec, from), true);
  // the check-in after it counts from there
  const later = applyCheckIn(dec, { [MF]: 213000 }, workAccounts(dec, [], ME, '2026-12-20'), '2026-12-20', '2026-12-20T10:00:00.000Z');
  assert.equal(markets(later, '2026-12-20'), 3000);
  // checked in this month: its surprise stays, with the money put in since on top of both figures
  const sip = [pay({ amount: 5000, category: 'SIP', date: '2026-12-08' })];
  const first = applyCheckIn(nov, { [MF]: 214000 }, workAccounts(nov, sip, ME, '2026-12-02'), '2026-12-02', '2026-12-02T10:00:00.000Z');
  assert.equal(markets(first, '2026-12-02', sip), 4000);
  const kept = change(first, '2026-12-10', sip);
  assert.equal((kept[MF] as WorthItem).a, 219000);
  assert.equal(markets(kept, '2026-12-10', sip), 4000, 'neither lost nor added again');
  assert.equal(marketUnchecked(kept, from), false);
  const second = applyCheckIn(kept, { [MF]: 220000 }, workAccounts(kept, sip, ME, '2026-12-15'), '2026-12-15', '2026-12-15T10:00:00.000Z');
  assert.equal(markets(second, '2026-12-15', sip), 5000, 'and the next surprise adds to it');
});

test('what confirming without a check-in keeps: nothing in the month an account was set up, nothing from the last day of the month before, never below zero', () => {
  const day = '2026-12-10';
  const change = (g: Goals) => changeAccount(g, BANK, { ...NO_SETTINGS, pay: ['UPI'] }, workAccounts(g, [], ME, day), day, `${day}T10:00:00.000Z`);
  const mf = (over: Partial<WorthItem>): Goals => ({ ...goals(), [MF]: { ...(goals()[MF] as WorthItem), a: 210000, d: '2026-12-02', p: 200000, pd: '2026-11-01', ...over } });
  const after = (g: Goals) => { const it = change(g)[MF] as WorthItem; return [it.a, it.d, it.p, it.pd]; };
  assert.deepEqual(after(mf({})), [210000, day, 200000, '2026-11-01'], 'checked in this month: kept, with the day it counts from');
  assert.deepEqual(after(mf({ p: null, pd: '' })), [210000, day, null, ''], 'set up this month, not checked yet');
  assert.deepEqual(after(mf({ d: '2026-11-30' })), [210000, day, null, ''], 'the last day of the month before is not this month');
  assert.deepEqual(after(mf({ d: '2026-12-01' }))[2], 200000, 'the 1st is');
  // checked in at 10,000 when 2,000 was expected, then 9,000 paid from it: 8,000 of surprise would put the earlier figure below zero
  const paid = [pay({ amount: 9000, category: 'Groceries', method: 'Cash', date: '2026-12-05' })];
  const low: Goals = { ...goals(), [MF]: { ...item(MF, 'Mutual funds', 'a', 'invest', 10000, { mk: true, pay: ['Cash'] }), d: '2026-12-02', p: 2000, pd: '2026-11-01' } };
  const below = changeAccount(low, BANK, { ...NO_SETTINGS, pay: ['UPI'] }, workAccounts(low, paid, ME, day), day, `${day}T10:00:00.000Z`)[MF] as WorthItem;
  assert.deepEqual([below.a, below.p, below.pd], [1000, null, ''], 'an item with a figure below zero would be dropped by other devices');
  // a bank's or a deposit's difference at a check-in is not a market move
  const bank: Goals = { ...goals(), [BANK]: { ...(goals()[BANK] as WorthItem), d: '2026-12-02', p: 70000, pd: '2026-11-01' } };
  assert.equal((change(bank)[BANK] as WorthItem).p, null);
  // marketUnchecked has the same edge
  assert.equal(marketUnchecked(mf({ d: '2026-11-30' }), '2026-11-30'), true);
  assert.equal(marketUnchecked(mf({ d: '2026-12-01' }), '2026-11-30'), false);
});

test('an item kept by hand and set up from its page starts fresh: the difference from an old typed value is not a market move', () => {
  const hand: Goals = { ...goals(), [MF]: { ...item(MF, 'Mutual funds', 'a', 'invest', 250000), p: 200000, pd: '2026-09-01' } };
  const up = changeAccount(hand, MF, { ...NO_SETTINGS, mk: true }, workAccounts(hand, [], ME, TODAY), TODAY, NOW);
  const mf = up[MF] as WorthItem;
  assert.deepEqual([mf.a, mf.d, mf.p, mf.pd], [250000, TODAY, null, '']);
  assert.equal(whyItMoved(up, [], ME, 0, '2026-11-30', TODAY).markets, 0);
  assert.equal(marketUnchecked(up, '2026-11-30'), true);
});

test('the shares of what raised net worth add up to 100 and leave out what lowered it', () => {
  const w = (saved: number, markets = 0, interest = 0, other = 0) => whyShares({ saved, markets, interest, other });
  assert.equal(w(113600), '100% from what you saved');
  assert.equal(w(90000, 8000, 0, 2000), '90% from what you saved, 8% markets, 2% everything else');
  assert.equal(w(90000, -8000, 10000), '90% from what you saved, 10% interest', 'a fall in the markets is not a share');
  assert.equal(w(-500, 1000), '100% markets');
  assert.equal(w(1, 1, 1), '34% from what you saved, 33% markets, 33% interest', 'rounded so that they add up');
  assert.equal(w(0), '');
  assert.equal(w(-100, -5, 0, -2), '');
});

// Whether the bell shows the check-in note that day (the check-in day is the 1st).
const noteOn = (g: Goals, day: string): boolean => {
  const w = workAccounts(g, [], ME, day);
  const worthCheck = { day: 1, last: lastCheckIn(g, w, day), asks: checkInAsks(g, w, day).length };
  return buildNotices({ today: day, nowMs: 0, dueItems: [], recurring: [], budgetRows: [], goals: [], groups: [], netWorth: null, worthCheck, lastBackupMs: null, hasPayments: false, sync: { mode: 'idle', pending: 0, lastSync: null, error: null }, sessions: null }, new Set(['networth'] as const), new Set()).length === 1;
};
// Every figure asked, left as the app has it.
const checkAll = (g: Goals, day: string): Goals => {
  const w = workAccounts(g, [], ME, day);
  return applyCheckIn(g, Object.fromEntries(checkInAsks(g, w, day).map((a) => [a.id, a.expected])), w, day, `${day}T10:00:00.000Z`);
};

test('the check-in note goes once everything asked is answered, a loan left at its estimate included, and comes back next month', () => {
  assert.equal(noteOn(goals(), '2026-12-01'), true);
  const done = checkAll(goals(), '2026-12-01');
  assert.equal((done[LOAN] as WorthItem).d, '2026-11-01', 'the estimate keeps counting from the day it was typed');
  assert.equal(noteOn(done, '2026-12-01'), false);
  assert.equal(noteOn(done, '2026-12-31'), false);
  assert.equal(noteOn(done, '2027-01-01'), true, 'a new month asks again');
  assert.equal(noteOn(checkAll(done, '2027-01-03'), '2027-01-03'), false);
  // all but the bank: it stays
  const w = workAccounts(goals(), [], ME, '2026-12-01');
  const most = Object.fromEntries(checkInAsks(goals(), w, '2026-12-01').filter((a) => a.id !== BANK).map((a) => [a.id, a.expected]));
  assert.equal(noteOn(applyCheckIn(goals(), most, w, '2026-12-01', NOW), '2026-12-01'), true);
});

test('changing what moves an account is not a check-in: the note stays, and the day it was last checked is kept', () => {
  const { [LOAN]: _loan, ...noLoan } = goals();
  const change = (g: Goals, day: string) => changeAccount(g, BANK, { ...settingsOf(g[BANK] as WorthItem)!, pay: ['UPI', 'Cash'] }, workAccounts(g, [], ME, day), day, `${day}T10:00:00.000Z`);
  const changed = change(noLoan, '2026-12-05');
  assert.equal((changed[MF] as WorthItem).d, '2026-12-05', 'confirmed at today\'s figure');
  assert.equal(settingsOf(changed[MF] as WorthItem)!.ck, '2026-11-01', 'but not checked');
  assert.equal(settingsOf(changed[BANK] as WorthItem)!.ck, '2026-11-01', 'the one changed neither');
  assert.equal(noteOn(changed, '2026-12-05'), true);
  assert.equal(noteOn(change(changed, '2026-12-07'), '2026-12-07'), true, 'however often');
  assert.equal(noteOn(checkAll(changed, '2026-12-08'), '2026-12-08'), false);
  assert.equal(noteOn(change(checkAll(noLoan, '2026-12-02'), '2026-12-09'), '2026-12-09'), false, 'a Change after the check-in does not bring it back');
  // the set-up counts as given; the day goes through a sync; a copy saved by an older version (no such day) falls back to its own day
  const started = startAccounts(noLoan, { [BANK]: 80000, [MF]: 200000, [FD]: 100000, [CARD]: 0 }, '2026-12-03', NOW);
  assert.equal(noteOn(started, '2026-12-03'), false);
  assert.equal(settingsOf(cleanGoals(JSON.parse(JSON.stringify(changed)))[MF] as WorthItem)!.ck, '2026-11-01');
  assert.equal(settingsOf(noLoan[MF] as WorthItem)!.ck, null);
  assert.equal(lastCheckIn(noLoan, workAccounts(noLoan, [], ME, TODAY), TODAY), '2026-11-01');
  // an item kept by hand, set up from its page: the day it was typed
  const hand: Goals = { ...noLoan, [MF]: { ...item(MF, 'Mutual funds', 'a', 'invest', 200000), d: '2026-11-15' } };
  assert.equal(settingsOf(changeAccount(hand, MF, { ...NO_SETTINGS, mk: true }, workAccounts(hand, [], ME, '2026-12-05'), '2026-12-05', NOW)[MF] as WorthItem)!.ck, '2026-11-15');
});

const correction = (amount: string, over = {}) => ({ name: 'Mutual funds', side: 'a' as const, cls: 'invest', amount, emi: '', rate: '', ...over });

test('correcting a figure typed wrong puts it right as of its day: payments since still count, and it is not a market move', () => {
  const sip = [pay({ amount: 5000, category: 'SIP', date: '2026-12-02' })];
  const from = '2026-11-30';
  const at = (g: Goals, day: string) => whyItMoved(g, sip, ME, 0, from, day).markets;
  // a set-up typo, put right the next day
  const started = startAccounts(goals(), { [MF]: 290000 }, TODAY, NOW);
  const fixed = correctAccount(started, MF, correction('210000'), '2026-12-03T10:00:00.000Z');
  assert.ok(fixed.ok);
  const mf = fixed.items[MF] as WorthItem;
  assert.deepEqual([mf.a, mf.d, mf.p, mf.pd], [210000, TODAY, null, ''], 'as of the same day');
  assert.equal(settingsOf(mf)!.at, NOW, 'a payment logged later that day still counts');
  assert.equal(at(fixed.items, '2026-12-03'), 0);
  assert.equal(workAccounts(fixed.items, sip, ME, '2026-12-03')[MF]!.value, 215000, 'the SIP since is on top');
  assert.ok(mf.t > (started[MF] as WorthItem).t, 'it syncs');
  assert.equal(marketUnchecked(fixed.items, from), true, 'it is not a check-in');
  // a check-in typed wrong (2,90,000 for 2,10,000, expected 2,00,000) shows its real move
  const checked = applyCheckIn(goals(), { [MF]: 290000 }, workAccounts(goals(), [], ME, TODAY), TODAY, NOW);
  assert.equal(at(checked, TODAY), 90000);
  const right = correctAccount(checked, MF, correction('210000'), '2026-12-03T10:00:00.000Z');
  assert.ok(right.ok);
  assert.equal(at(right.items, '2026-12-03'), 10000);
  assert.deepEqual([settingsOf(right.items[MF] as WorthItem)!.ck, lastCheckIn(right.items, {}, TODAY)], [TODAY, '2026-11-01']);
  // a name or a kind alone changes no figure
  const named = correctAccount(checked, MF, correction('290000', { name: 'Index fund', cls: 'retire' }), NOW);
  assert.ok(named.ok);
  const n2 = named.items[MF] as WorthItem;
  assert.deepEqual([n2.n, n2.c, n2.a, n2.d, n2.p], ['Index fund', 'retire', 290000, TODAY, 200000]);
  assert.deepEqual(settingsOf(n2), settingsOf(checked[MF] as WorthItem), 'what moves it stays');
  // refused: a bad figure, the other side, something gone
  assert.equal(correctAccount(checked, MF, correction('abc'), NOW).ok, false);
  assert.equal(correctAccount(checked, MF, correction('-5'), NOW).ok, false);
  assert.equal(correctAccount(checked, MF, correction('5', { side: 'd', cls: 'card' }), NOW).ok, false);
  assert.equal(correctAccount({ ...checked, [MF]: { ...(checked[MF] as WorthItem), x: 1 } }, MF, correction('5'), NOW).ok, false);
  assert.equal(correctAccount(checked, U(999), correction('5'), NOW).ok, false);
});

test('the form of an item: an account is corrected and starts from its confirmed figure; anything else gets its new value today', () => {
  const g = goals();
  const acc = editItem(g, MF, correction('250000'), '2026-12-05', NOW);
  assert.ok(acc.ok);
  assert.deepEqual([(acc.items[MF] as WorthItem).a, (acc.items[MF] as WorthItem).d, (acc.items[MF] as WorthItem).p], [250000, '2026-11-01', null], 'as of its day, no earlier figure kept');
  const gold = U(6);
  const hand: Goals = { ...g, [gold]: item(gold, 'Gold', 'a', 'gold', 50000) };
  const val = editItem(hand, gold, correction('60000', { name: 'Gold', cls: 'gold' }), '2026-12-05', NOW);
  assert.ok(val.ok);
  assert.deepEqual([(val.items[gold] as WorthItem).a, (val.items[gold] as WorthItem).d, (val.items[gold] as WorthItem).p], [60000, '2026-12-05', 50000], 'by hand: a new value today, as before');
  assert.equal(editItem(g, U(999), correction('1'), '2026-12-05', NOW).ok, false);
  assert.equal(formFigure(g[MF] as WorthItem, '2026-12-05'), 200000);
  assert.equal(formFigure(g[LOAN] as WorthItem, '2026-12-01'), 16200, 'a loan kept by hand starts from its estimate');
  const odd: WorthItem = { ...(g[CARD] as WorthItem), c: 'loan', a: 20000, e: 4000, r: 12 };
  assert.equal(formFigure(odd, '2026-12-01'), 20000, 'an account never does');
  // terms and the change time of a correction
  const loan = correctAccount({ ...g, [CARD]: odd }, CARD, { name: 'Card', side: 'd', cls: 'card', amount: '20000', emi: '', rate: '' }, '2020-01-01T00:00:00.000Z');
  assert.ok(loan.ok);
  const c = loan.items[CARD] as WorthItem;
  assert.deepEqual([c.c, c.e, c.r], ['card', 0, 0], 'terms belong to a loan only');
  assert.ok(c.t > odd.t, 'a device whose clock is behind still wins');
});

test('the day last checked survives a second Change, keep by hand, another account taking its way of paying, and a clock that was ahead', () => {
  const { [LOAN]: _loan, ...g } = goals();
  const w = (x: Goals, d: string) => workAccounts(x, [], ME, d);
  const at = (d: string) => `${d}T10:00:00.000Z`;
  const bank = (x: Goals, pay: AccountSettings['pay'], d: string) => changeAccount(x, BANK, { ...settingsOf(x[BANK] as WorthItem)!, pay }, w(x, d), d, at(d));
  const twice = bank(bank(g, ['UPI', 'Cash'], '2026-12-05'), ['UPI'], '2026-12-06');
  assert.equal(settingsOf(twice[BANK] as WorthItem)!.ck, '2026-11-01');
  assert.equal(noteOn(twice, '2026-12-06'), true);
  // the bank is answered on the 2nd, the fund is not and is kept by hand on the 5th: it is still to be asked
  const half = applyCheckIn(g, { [BANK]: 80000 }, w(g, '2026-12-02'), '2026-12-02', at('2026-12-02'));
  const hand = changeAccount(half, MF, null, w(half, '2026-12-05'), '2026-12-05', at('2026-12-05'));
  assert.equal(settingsOf(hand[MF] as WorthItem), null);
  assert.deepEqual([(hand[MF] as WorthItem).a, (hand[MF] as WorthItem).d], [200000, '2026-11-01']);
  assert.equal(noteOn(hand, '2026-12-05'), true);
  const again = changeAccount(hand, MF, { ...NO_SETTINGS, mk: true }, w(hand, '2026-12-07'), '2026-12-07', at('2026-12-07'));
  assert.equal(noteOn(again, '2026-12-07'), true, 'set up again: still');
  assert.equal(noteOn(checkAll(again, '2026-12-08'), '2026-12-08'), false);
  // the fund takes UPI from the bank: the bank keeps its day
  const changed = bank(g, ['UPI', 'Cash'], '2026-12-05');
  const taken = setSettings(changed, MF, { ...settingsOf(changed[MF] as WorthItem)!, pay: ['UPI'] }, at('2026-12-06'));
  assert.deepEqual([settingsOf(taken[BANK] as WorthItem)!.pay, settingsOf(taken[BANK] as WorthItem)!.ck], [['Cash'], '2026-11-01']);
  // a check-in saved while the clock was ahead does not hide the notes until then
  const ahead = checkAll(g, '2027-08-01');
  const back = bank(ahead, ['UPI', 'Cash'], '2026-12-05');
  assert.equal(noteOn(back, '2027-01-01'), true);
  // and kept by hand, its day is not ahead of today either
  assert.equal((changeAccount(ahead, MF, null, w(ahead, '2026-12-05'), '2026-12-05', at('2026-12-05'))[MF] as WorthItem).d, '2026-12-05');
  // an account turned into a loan (before 2.3.3): kept by hand, the estimate counts from today, not again from its old day
  const loan: Goals = { ...g, [CARD]: { ...(g[CARD] as WorthItem), c: 'loan', a: 50000, e: 5000, r: 12 } };
  const kept = changeAccount(loan, CARD, null, w(loan, '2027-06-03'), '2027-06-03', at('2027-06-03'))[CARD] as WorthItem;
  assert.deepEqual([kept.a, kept.d, formFigure(kept, '2027-06-03')], [50000, '2027-06-03', 50000]);
});

test('a month whose last figure before it was recorded days early counts from that day, and says so', () => {
  // Plan last opened on 28 November: the payments of 29 and 30 November are part of the change, not "everything else"
  const g: Goals = recordWorked(goals(), 400000, '2026-11-28', '2026-11-28T10:00:00.000Z');
  const es = [
    pay({ amount: 3000, category: 'Groceries', date: '2026-11-29' }),
    pay({ amount: 2000, category: 'Groceries', date: '2026-12-03' }),
    pay({ amount: 900, category: 'Groceries', date: '2026-11-28' }), // already in the 28 November figure
  ];
  const why = whyItMoved(g, es, ME, 395000, dayBeforeMonth('2026-12-05'), '2026-12-05');
  assert.equal(why.from, '2026-11-28');
  assert.equal(why.since, '2026-11-29', 'the card says "since 29 Nov", not "since 1 Dec"');
  assert.equal(why.start, 400000);
  assert.equal(why.change, -5000);
  assert.equal(why.saved, -5000, 'both payments after the figure');
  assert.equal(why.other, round(-5000 - why.saved - why.markets - why.interest - why.fixes));
  // a figure recorded on the last day of the month before: the month is counted from the 1st, as before
  const onTime = whyItMoved(recordWorked(goals(), 400000, '2026-11-30', '2026-11-30T10:00:00.000Z'), es, ME, 398000, '2026-11-30', '2026-12-05');
  assert.deepEqual([onTime.since, onTime.saved], ['2026-12-01', -2000]);
});
