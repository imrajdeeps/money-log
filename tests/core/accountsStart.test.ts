// 2.4.1: an account below zero is no longer set to 0 by a change elsewhere, and cash and bank can count payments from a day of your choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_SETTINGS, belowZero, canStartFrom, changeAccount, changeBlockedBy, dayAfter, dayBefore, earliestStart, firstFlowDay, settingsField, settingsOf, startFrom, whyItMoved, withStart, workAccounts } from '../../src/core/accounts.ts';
import type { AccountSettings } from '../../src/core/accounts.ts';
import type { Goals, WorthItem } from '../../src/core/goals.ts';
import { cleanGoals } from '../../src/core/goals.ts';
import { makeEntry } from '../../src/core/logic.ts';
import { snapshotWorth } from '../../src/core/worth.ts';
import type { Entry, NewEntryInput } from '../../src/core/logic.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(900);
const TODAY = '2026-12-02';
const NOW = '2026-12-02T12:00:00.000Z';
const HDFC = U(1); const ICICI = U(2); const GROWW = U(3); const FD = U(4);
const item = (id: string, n: string, c: string, a: number, d: string, w: Partial<AccountSettings>): WorthItem => ({
  id, k: 'w', n, s: 'a', c, a, d, p: null, pd: '', e: 0, r: 0, x: 0, t: '2026-11-01T10:00:00.000Z', w: settingsField({ ...NO_SETTINGS, ...w }),
});
const of = (...i: WorthItem[]): Goals => Object.fromEntries(i.map((x) => [x.id, x]));
let n = 0;
const pay = (over: Partial<NewEntryInput> & { date: string }): Entry =>
  ({ ...makeEntry({ amount: 100, category: 'Groceries', method: 'UPI', note: '', ...over }, `${over.date}T10:00:00.000Z`, U(500 + ++n)), owner_id: ME });
const work = (g: Goals, e: Entry[]) => workAccounts(g, e, ME, TODAY);
const values = (g: Goals, e: Entry[]) => Object.fromEntries(Object.entries(work(g, e)).map(([k, w]) => [k, w.value]));

test('an account below zero: a change that leaves its payments where they are leaves it as it is (it was set to 0)', () => {
  const g = of(item(HDFC, 'HDFC', 'liquid', 10000, '2026-11-01', { pay: ['UPI'] }), item(GROWW, 'Groww', 'invest', 50000, '2026-11-01', { mk: true, cat: ['Stocks'] }));
  const e = [pay({ amount: 12000, date: '2026-11-10' })];
  assert.deepEqual([...belowZero(g, work(g, e))], [HDFC]);
  const out = changeAccount(g, GROWW, { ...settingsOf(g[GROWW] as WorthItem)!, cat: ['Stocks', 'Gold'] }, work(g, e), TODAY, NOW);
  const hdfc = out[HDFC] as WorthItem;
  assert.deepEqual([hdfc.a, hdfc.d], [10000, '2026-11-01'], 'not confirmed: it keeps its day');
  assert.equal(values(out, e)[HDFC], -2000, 'and its figure');
  assert.equal(changeBlockedBy(g, work(g, e), work(out, e)), null);
  assert.equal((out[GROWW] as WorthItem).d, TODAY, 'the others are confirmed as before');
});

test('an account below zero: a change that moves its payments away is refused, because it would make up money', () => {
  const g = of(item(HDFC, 'HDFC', 'liquid', 10000, '2026-11-01', { pay: ['UPI'] }), item(ICICI, 'ICICI', 'liquid', 5000, '2026-12-01', {}));
  const e = [pay({ amount: 12000, date: '2026-11-10' })];
  const out = changeAccount(g, ICICI, { ...settingsOf(g[ICICI] as WorthItem)!, pay: ['UPI'] }, work(g, e), TODAY, NOW);
  assert.equal(values(out, e)[HDFC], 10000, 'left on its day, it would jump from −2,000 to 10,000');
  assert.deepEqual(changeBlockedBy(g, work(g, e), work(out, e)), { id: HDFC, name: 'HDFC', value: -2000 });
  assert.equal(changeBlockedBy(g, work(g, e), work(out, e), new Set([HDFC])), null, 'unless this very change gives it a figure');
});

test('an account below zero that is itself changed keeps its day and moment, so its figure stays when its payments stay', () => {
  const g = of(item(HDFC, 'HDFC', 'liquid', 10000, '2026-11-01', { pay: ['UPI'], at: '2026-11-01T09:00:00.000Z' }));
  const e = [pay({ amount: 12000, date: '2026-11-10' })];
  const out = changeAccount(g, HDFC, { ...settingsOf(g[HDFC] as WorthItem)!, cat: ['Savings'] }, work(g, e), TODAY, NOW);
  assert.deepEqual([(out[HDFC] as WorthItem).a, (out[HDFC] as WorthItem).d, settingsOf(out[HDFC] as WorthItem)!.at], [10000, '2026-11-01', '2026-11-01T09:00:00.000Z']);
  assert.deepEqual(settingsOf(out[HDFC] as WorthItem)!.cat, ['Savings']);
  assert.equal(values(out, e)[HDFC], -2000);
  assert.equal(changeBlockedBy(g, work(g, e), work(out, e)), null);
  const byHand = changeAccount(g, HDFC, null, work(g, e), TODAY, NOW);
  assert.notEqual(changeBlockedBy(g, work(g, e), work(byHand, e)), null, 'kept by hand, its worked-out figure would go: refused');
});

const bankStart = () => {
  const g = of(item(HDFC, 'HDFC', 'liquid', 0, '2026-12-01', { pay: ['UPI'], inc: true }), item(GROWW, 'Groww', 'invest', 50000, '2026-12-01', { mk: true, cat: ['Stocks'] }));
  const e = [pay({ amount: 60000, category: 'Salary', kind: 'in', date: '2026-10-31' }), pay({ amount: 20000, category: 'Rent', date: '2026-11-05' }),
    pay({ amount: 10000, category: 'Stocks', date: '2026-11-10' }), pay({ amount: 3300, date: '2026-11-20' })];
  return { g, e };
};

test('a start date: the account holds the opening at the start of that day, and every payment from that day on counts', () => {
  const { g, e } = bankStart();
  assert.equal(dayBefore('2026-11-01'), '2026-10-31');
  assert.equal(dayBefore('2026-03-01'), '2026-02-28');
  assert.equal(firstFlowDay(g, HDFC, e, ME, TODAY), '2026-10-31');
  assert.equal(values(withStart(g, HDFC, '2026-10-31', 2000), e)[HDFC], 28700, '2,000 + 60,000 − 20,000 − 10,000 − 3,300');
  assert.equal(values(withStart(g, HDFC, '2026-10-31', 0), e)[HDFC], 26700);
  assert.equal(values(withStart(g, HDFC, '2026-11-15', 32000), e)[HDFC], 28700, 'from a later day, only the payments from it');
  assert.equal(values(withStart(g, HDFC, '2026-11-15', 32000), e)[GROWW], 50000, 'Groww keeps its own day: the Stocks payment is in its value already');
  const saved = startFrom(g, HDFC, '2026-10-31', 2000, 28700, TODAY, NOW);
  const s = settingsOf(saved[HDFC] as WorthItem)!;
  assert.deepEqual([(saved[HDFC] as WorthItem).a, (saved[HDFC] as WorthItem).d, s.at, s.fx], [2000, '2026-10-30', null, [{ d: TODAY, a: 28700 }]]);
  assert.equal(values(saved, e)[HDFC], 28700);
  // what survives a round trip through the cleaning every device does
  assert.deepEqual(settingsOf(cleanGoals(saved)[HDFC] as WorthItem)!.fx, [{ d: TODAY, a: 28700 }]);
});

test('a start date is refused for a day ahead, a bad figure, and an account that is not cash or bank', () => {
  const { g } = bankStart();
  assert.equal(startFrom(g, HDFC, '2026-12-03', 2000, 0, TODAY, NOW), g);
  assert.equal(startFrom(g, HDFC, '2026-11-01', -1, 0, TODAY, NOW), g);
  assert.equal(startFrom(g, HDFC, '2026-11-01', 10.005, 0, TODAY, NOW), g);
  assert.equal(canStartFrom(g[HDFC] as WorthItem, {}), true);
  assert.equal(canStartFrom(g[GROWW] as WorthItem, {}), false, 'a market value already holds what was bought before');
  assert.equal(canStartFrom(item(FD, 'FD', 'liquid', 1000, '2026-11-01', { ir: 7 }), {}), false, 'no interest until it is worked out in steps');
});

test('Why it moved: a start date changed by hand has its own line, not saving and not everything else', () => {
  const { g, e } = bankStart();
  const saved = startFrom(g, HDFC, '2026-10-31', 2000, 28700, TODAY, NOW);
  const withPoint = snapshotWorth(saved, 50000, '2026-11-30', '2026-11-30T20:00:00.000Z'); // net worth on 30 Nov: the bank at 0 and Groww
  const why = whyItMoved(withPoint, e, ME, 78700, '2026-11-30', TODAY);
  assert.deepEqual([why.change, why.saved, why.fixes, why.other], [28700, 0, 28700, 0], 'all of the change is the start date');
  assert.equal(whyItMoved(saved, e, ME, 78700, '2026-12-02', '2026-12-31').fixes, 0, 'only in the period it was made');
});

test('a change made later keeps the start date’s line, and a change that confirms the account keeps its figure', () => {
  const { g, e } = bankStart();
  const saved = startFrom(g, HDFC, '2026-10-31', 2000, 28700, TODAY, NOW);
  const changed = changeAccount(saved, GROWW, { ...settingsOf(saved[GROWW] as WorthItem)!, cat: ['Stocks', 'Gold'] }, work(saved, e), TODAY, NOW);
  assert.equal(values(changed, e)[HDFC], 28700);
  assert.deepEqual(settingsOf(changed[HDFC] as WorthItem)!.fx, [{ d: TODAY, a: 28700 }]);
});

test('the account below zero is the one changed: the others are still confirmed first, so nothing appears or vanishes', () => {
  const B = HDFC; const L = ICICI;
  // A: Card moves onto L. B had a card payment before L's day: confirmed first, B keeps it
  const g = of(item(B, 'Bank', 'liquid', 1000, '2026-11-01', { pay: ['Card'] }), item(L, 'Cash', 'liquid', 0, '2026-11-20', { pay: ['UPI'] }));
  const e = [pay({ amount: 300, method: 'Card', date: '2026-11-10' }), pay({ amount: 500, date: '2026-11-25' })];
  assert.deepEqual(values(g, e), { [B]: 700, [L]: -500 });
  const a = changeAccount(g, L, { ...settingsOf(g[L] as WorthItem)!, pay: ['UPI', 'Card'] }, work(g, e), TODAY, NOW);
  assert.deepEqual(values(a, e), { [B]: 700, [L]: -500 }, 'no ₹300 made up');
  assert.equal(changeBlockedBy(g, work(g, e), work(a, e)), null);
  // A2: UPI taken off L moves the account used when a payment names none to B; an Udhaar before L's day must not land on B again
  const g2 = of(item(B, 'Bank', 'liquid', 1000, '2026-11-01', { pay: ['Card'] }), item(L, 'Cash', 'liquid', 0, '2026-11-20', { pay: ['UPI', 'Cash'] }));
  const u = { k: 'u', id: U(700), n: 'Ravi', w: 'gave', a: 400, d: '2026-11-10', s: 0, x: 0, t: '2026-11-10T10:00:00.000Z' };
  const cash = (x: Goals) => workAccounts(x, e, ME, TODAY, [{ id: u.id, date: u.d, at: null, label: 'Udhaar', amount: -400 }]);
  const v = (x: Goals) => Object.fromEntries(Object.entries(cash(x)).map(([k, w]) => [k, w.value]));
  const before = v(g2);
  const a2 = changeAccount(g2, L, { ...settingsOf(g2[L] as WorthItem)!, pay: ['Cash'] }, cash(g2), TODAY, NOW);
  assert.equal(v(a2)[B], before[B], 'no ₹400 vanishes from the bank');
});

test('a card paid more than was owed (outside Settings) is below zero too, and is not set to 0 by a change elsewhere', () => {
  const card: WorthItem = { ...item(FD, 'Old card', 'card', 1000, '2026-11-01', { pay: ['Card'], cat: ['Credit card bill'] }), s: 'd' };
  const g = of(item(HDFC, 'HDFC', 'liquid', 50000, '2026-11-01', { pay: ['UPI'] }), card, item(GROWW, 'Groww', 'invest', 0, '2026-11-01', { mk: true }));
  const e = [pay({ amount: 3000, category: 'Credit card bill', date: '2026-11-10' })];
  assert.equal(values(g, e)[FD], -2000);
  const out = changeAccount(g, GROWW, { ...settingsOf(g[GROWW] as WorthItem)!, cat: ['Stocks'] }, work(g, e), TODAY, NOW);
  assert.equal(values(out, e)[FD], -2000);
});

test('a start date cannot go back before the last change of what moves the accounts, and keeps the start date’s own lines', () => {
  const { g, e } = bankStart();
  assert.equal(earliestStart(g), null, 'nothing changed in this version yet');
  const changed = changeAccount(g, GROWW, { ...settingsOf(g[GROWW] as WorthItem)!, cat: ['Stocks', 'Gold'] }, work(g, e), '2026-11-20', '2026-11-20T10:00:00.000Z');
  assert.equal(earliestStart(changed), '2026-11-20');
  assert.equal(settingsOf(changed[HDFC] as WorthItem)!.sc, '2026-11-20', 'every account confirmed by the change knows the day, so removing the changed one keeps it');
  const again = changeAccount(changed, HDFC, { ...settingsOf(changed[HDFC] as WorthItem)!, cat: ['Savings'] }, work(changed, e), '2026-11-25', '2026-11-25T10:00:00.000Z');
  assert.equal(earliestStart(again), '2026-11-25', 'the latest change counts');
  const mixed = of(item(HDFC, 'HDFC', 'liquid', 0, '2026-11-01', { pay: ['UPI'], sc: '2026-11-20' }), item(GROWW, 'Groww', 'invest', 0, '2026-11-01', { mk: true, sc: '2026-11-25' }), item(FD, 'Cash', 'liquid', 0, '2026-11-01', {}));
  assert.equal(earliestStart(mixed), '2026-11-25', 'the latest of the accounts, whatever their order');
  const fx = [{ d: '2026-11-02', a: 500 }];
  const withFx = { ...g, [GROWW]: { ...(g[GROWW] as WorthItem), w: settingsField({ ...settingsOf(g[GROWW] as WorthItem)!, fx }) } };
  const kept = changeAccount(withFx, GROWW, { ...settingsOf(withFx[GROWW] as WorthItem)!, fx: [] }, work(withFx, e), TODAY, NOW);
  assert.deepEqual(settingsOf(kept[GROWW] as WorthItem)!.fx, fx, 'the lines come from what it had, not from the form');
  assert.equal(dayAfter('2026-12-31'), '2027-01-01');
  assert.equal(dayAfter('2028-02-28'), '2028-02-29');
  assert.equal(startFrom(g, GROWW, '2026-11-01', 0, 0, TODAY, NOW), g, 'refused for a market value in the core too');
});
