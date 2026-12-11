import test from 'node:test';
import assert from 'node:assert/strict';
import { itemFor, BILL_CATEGORY, addCard, addFix, billCardOf, cleanCards, dueDay, editCard, isBillCategory, lastStatement, mainCard, mainOn, makeMain, mergeCards, nextStatement, recurCard, removeCard, repeatPaidWith, sameCards, setCardOff, setOpening, setRecurCard, setRepeatPay, statementFor, usableCards } from '../../src/core/cards.ts';
import type { Card, CardInput, Cards } from '../../src/core/cards.ts';
import { cleanLinks, keepLink, markSent, mergeLinks, rekeyLinks, restoreLink, setLink } from '../../src/core/cardLinks.ts';
import { ledgerOf, owedOn, spentOnBills } from '../../src/core/cardLedger.ts';
import type { LedgerEvent } from '../../src/core/cardLedger.ts';
import { cardView, dueBills, keptCopies, movedToCards, paidWith, withoutBills } from '../../src/core/cardView.ts';
import { checkInAsks, whyItMoved, workAccounts } from '../../src/core/accounts.ts';
import { budgetEntries } from '../../src/core/logic.ts';
import type { Entry, Method } from '../../src/core/logic.ts';
import type { Goals } from '../../src/core/goals.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const GROUP = '33333333-3333-4333-8333-333333333333';
const H = '44444444-4444-4444-8444-444444444444';
const I = '55555555-5555-4555-8555-555555555555';
const D = '66666666-6666-4666-8666-666666666666';
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = '2026-12-01T06:00:00.000Z';
const base: CardInput = { name: 'HDFC', kind: 'c', statementDay: 25, dueDay: 15, owed: 12000, bill: 9000, billToday: false, logged: true, account: null, cats: [], main: false };
const add = (cards: Cards, o: Partial<CardInput>, id: string, day = '2026-12-01', now = NOW): Cards => {
  const r = addCard(cards, { ...base, ...o }, day, now, id);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r.cards;
};
const one = add({}, {}, H);
const card = (cards: Cards, id = H) => cards[id] as Card;
let n = 0;
const ev = (date: string, kind: LedgerEvent['kind'], amount: number, o: Partial<LedgerEvent> = {}): LedgerEvent => ({ id: uid(++n), date, at: `${date}T10:00:00.000Z`, kind, amount, label: '', bill: null, ahead: false, ...o });
const entry = (o: Partial<Entry> & { amount: number; entry_date: string }): Entry => ({
  id: uid(++n), owner_id: null, kind: 'out', category: 'Groceries', note: '', method: null, created_at: `${o.entry_date}T10:00:00.000Z`, updated_at: `${o.entry_date}T10:00:00.000Z`,
  deleted_at: null, exported_at: null, group_id: null, paid_by: null, shares: null, share_of: null, dirty: 0, ...o,
});
const byFriend = (o: Partial<Entry> & { amount: number; entry_date: string }): Entry => entry({ owner_id: FRIEND, group_id: GROUP, paid_by: ME, shares: { [ME]: o.amount / 2, [FRIEND]: o.amount / 2 }, ...o });
const view = (cards: Cards, entries: Entry[], links = {}, today = '2026-12-31') => cardView({ cards, links, entries, me: ME, today });

// ---------------------------------------------------------------- the bill (the table of docs/prd-2.4.md)
const told = (events: LedgerEvent[], today: string, c = card(one)) => {
  const l = ledgerOf(c, events, today);
  return { owed: l.owed, pay: l.bills.map((b) => `${b.left} ${b.due}${b.overdue ? ' overdue' : ''}`), next: l.next.left };
};

test('cards: every line of the plan\'s table', () => {
  assert.deepEqual(told([], '2026-12-02'), { owed: 12000, pay: ['9000 2026-12-15'], next: 3000 });
  assert.deepEqual(told([ev('2026-12-10', 'pay', 4000)], '2026-12-10'), { owed: 8000, pay: ['5000 2026-12-15'], next: 3000 });
  assert.deepEqual(told([ev('2026-12-10', 'credit', 2000)], '2026-12-10'), { owed: 10000, pay: ['7000 2026-12-15'], next: 3000 });
  assert.deepEqual(told([ev('2026-12-05', 'buy', 7000), ev('2026-12-15', 'pay', 9000)], '2026-12-16'), { owed: 10000, pay: [], next: 10000 });
  assert.deepEqual(told([ev('2026-12-05', 'buy', 7000)], '2026-12-26'), { owed: 19000, pay: ['9000 2026-12-15 overdue', '10000 2027-01-15'], next: 0 });
  assert.deepEqual(told([ev('2026-12-25', 'buy', 800), ev('2026-12-15', 'pay', 9000)], '2026-12-26'), { owed: 3800, pay: ['3800 2027-01-15'], next: 0 });
  assert.deepEqual(told([ev('2026-12-25', 'buy', 800, { bill: '2027-01-25' }), ev('2026-12-15', 'pay', 9000)], '2026-12-26'), { owed: 3800, pay: ['3000 2027-01-15'], next: 800 });
});

test('cards: what is above what was owed is spending, and never lowers the card; paid ahead, it waits on the card', () => {
  const zero = card(add({}, { owed: 0, bill: 0 }, H));
  const six = Array.from({ length: 6 }, (_, i) => [ev(`2027-0${i + 1}-03`, 'buy', 8000), ev(`2027-0${i + 1}-28`, 'pay', 12400)]).flat();
  const spent = [...spentOnBills(zero, six).values()];
  assert.deepEqual(spent, [4400, 4400, 4400, 4400, 4400, 4400]); // 48,000 bought and 26,400 not logged: 74,400 in six months
  assert.equal(ledgerOf(zero, six, '2027-07-01').owed, 0);
  const ahead = [ev('2026-12-03', 'pay', 5000, { ahead: true }), ev('2026-12-05', 'buy', 3000)];
  assert.deepEqual([...spentOnBills(zero, ahead).values()], [0]);
  assert.equal(ledgerOf(zero, ahead, '2026-12-06').owed, -2000);
  assert.equal(ledgerOf(zero, ahead, '2026-12-06').credit, 2000);
});

test('cards: paying what was owed at the set-up counts as spending when those purchases were not logged', () => {
  const c = card(add({}, { logged: false }, H));
  const pay = ev('2026-12-15', 'pay', 13000);
  assert.deepEqual([...spentOnBills(c, [pay]).values()], [13000]); // 12,000 of the opening, 1,000 above it
  assert.deepEqual([...spentOnBills(card(one), [pay]).values()], [1000]);
});

test('cards: within a day purchases come first, whatever order they were logged in', () => {
  const zero = card(add({}, { owed: 0, bill: 0 }, H));
  const pay = ev('2026-12-05', 'pay', 1000, { at: '2026-12-05T01:00:00.000Z' });
  const buy = ev('2026-12-05', 'buy', 1000, { at: '2026-12-05T20:00:00.000Z' });
  assert.deepEqual([...spentOnBills(zero, [pay, buy]).values()], [0]);
  assert.deepEqual([...spentOnBills(zero, [buy, pay]).values()], [0]);
});

test('cards: random cases add up, and every order of the same events gives the same', () => {
  let seed = 7;
  const r = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % k; };
  for (let i = 0; i < 3000; i++) {
    const owed = r(20) * 100;
    const c = card(add({}, { owed, bill: Math.min(owed, r(20) * 100), statementDay: 1 + r(31), dueDay: 1 + r(31), logged: r(2) === 0 }, H));
    const events = Array.from({ length: r(14) }, () => ev(new Date(Date.UTC(2026, 11, 2 + r(200))).toISOString().slice(0, 10), (['buy', 'pay', 'credit'] as const)[r(3)]!, (1 + r(30)) * 100, { ahead: r(3) === 0 }));
    const l = ledgerOf(c, events, '2027-07-01');
    assert.deepEqual(ledgerOf(c, [...events].reverse(), '2027-07-01').bills, l.bills);
    const sum = (k: string) => events.filter((e) => e.kind === k).reduce((a, e) => a + e.amount, 0);
    const notMoved = l.overs.filter((o) => !o.ahead).reduce((a, o) => a + o.over, 0);
    assert.equal(l.owed, owed + sum('buy') - sum('credit') - sum('pay') + notMoved);
    assert.equal(l.bills.reduce((a, b) => a + b.left, 0) + l.next.left - l.credit, l.owed);
    assert.ok(l.credit >= 0 && l.owed >= -l.credit);
    const s = statementFor(c, '2027-03-30');
    assert.ok(s >= '2027-03-30' && dueDay(c, s) > s && nextStatement(c, s) > s);
  }
});

test('cards: the days: short months, the due day after the statement, the statement day itself', () => {
  const c = { days: [{ f: '2026-12-01', s: 31, u: 30 }], op: '2026-11-30' };
  assert.equal(nextStatement(c, '2027-01-31'), '2027-02-28');
  assert.equal(dueDay(c, '2027-01-31'), '2027-02-28');
  assert.equal(dueDay({ days: [{ f: '2026-12-01', s: 10, u: 30 }] }, '2027-02-10'), '2027-02-28');
  assert.equal(statementFor(c, '2027-02-28'), '2027-02-28');
  assert.deepEqual(lastStatement(25, '2026-12-25'), { before: '2026-11-25', today: true });
  assert.deepEqual(lastStatement(25, '2026-12-26'), { before: '2026-12-25', today: false });
  const on = card(add({}, { billToday: true }, H, '2026-12-25', '2026-12-25T06:00:00.000Z'));
  assert.deepEqual(told([], '2026-12-26', on), { owed: 12000, pay: ['9000 2027-01-15'], next: 3000 });
  const before = card(add({}, {}, H, '2026-12-25', '2026-12-25T06:00:00.000Z'));
  assert.deepEqual(told([], '2026-12-26', before).pay, ['9000 2026-12-15 overdue', '3000 2027-01-15']);
});

test('cards: new days count from the statement after the next one; before the first they put a wrong one right', () => {
  const now = (cards: Cards, s: number, u: number, today: string) => { const r = editCard(cards, H, { name: 'HDFC', statementDay: s, dueDay: u, account: null }, today, '2027-02-01T00:00:00.000Z'); assert.ok(r.ok); return r.cards; };
  const early = card(now(one, 20, 10, '2026-12-10'));
  assert.deepEqual(early.days, [{ f: '2026-12-01', s: 20, u: 10 }]);
  const late = card(now(one, 5, 20, '2027-01-10'));
  assert.equal(statementFor(late, '2027-01-12'), '2027-01-25');
  assert.equal(dueDay(late, '2026-12-25'), '2027-01-15');
  assert.equal(nextStatement(late, '2027-01-25'), '2027-02-05');
  assert.equal(dueDay(late, '2027-02-05'), '2027-02-20');
});

test('cards: what the statement says is what was owed at the end of its day, before later payments', () => {
  const events = [ev('2026-12-05', 'buy', 7000), ev('2026-12-28', 'pay', 4000)];
  assert.equal(owedOn(card(one), events, '2026-12-25'), 19000);
});

// ---------------------------------------------------------------- how a payment was paid
test('cards: none set up: every payment goes where it goes today, and nothing is taken out of spending', () => {
  const e = entry({ amount: 500, entry_date: '2026-12-05', method: 'Card' });
  const v = view({}, [e]);
  assert.equal(v.any, false);
  assert.equal(v.paidWith(e).asIs, true);
  assert.equal(withoutBills([e], v)[0], e);
});

test('cards: a card payment that names none goes on the card that was main on its day, and changing it moves nothing', () => {
  const two = makeMain(add(one, { name: 'ICICI', owed: 0, bill: 0 }, I), I, '2026-12-20', '2026-12-20T06:00:00.000Z');
  assert.equal(mainCard(two)?.id, I);
  assert.equal(mainOn(two, '2026-12-20')?.id, H);
  assert.equal(mainOn(two, '2026-12-21')?.id, I);
  const e = entry({ amount: 9000, entry_date: '2026-12-10', method: 'Card' });
  assert.equal(view(two, [e]).paidWith(e).card?.id, H);
  const named = entry({ amount: 100, entry_date: '2026-12-10', method: 'Card' });
  const links = setLink({}, named.id, { card: I }, NOW);
  assert.equal(view(two, [named], links).paidWith(named).card?.id, I);
  const older = { ...named, method: 'UPI' as Method }; // changed to UPI on a device that knows nothing of cards
  assert.equal(view(two, [older], links).paidWith(older).card, null);
});

test('cards: a payment before the set-up stays where it was; that day, what was logged before it', () => {
  const at = (date: string, time: string) => { const e = entry({ amount: 10, entry_date: date, method: 'Card', created_at: `${date}T${time}:00.000Z` }); return view(one, [e]).paidWith(e).card?.id ?? null; };
  assert.equal(at('2026-11-30', '23:00'), null);
  assert.equal(at('2026-12-01', '05:00'), null);
  assert.equal(at('2026-12-01', '07:00'), H);
});

test('cards: an expense a friend added that the person paid waits, and leaves the bank, whatever the friend chose', () => {
  const e = byFriend({ amount: 1800, entry_date: '2026-12-06', method: 'Card' });
  const v = view(one, [e]);
  assert.deepEqual([v.paidWith(e).waiting, v.paidWith(e).card, v.paidWith(e).method], [true, null, null]);
  assert.deepEqual(v.waiting.map((x) => x.id), [e.id]);
  const links = setLink({}, e.id, { how: 'Card', card: H }, NOW);
  assert.equal(view(one, [e], links).ledgers.get(H)!.owed, 13800);
  assert.equal(view(one, [e], setLink({}, e.id, { how: 'Cash' }, NOW)).paidWith(e).method, 'Cash');
  const older = byFriend({ amount: 1800, entry_date: '2026-11-20', method: 'Card' });
  assert.equal(view(one, [older]).paidWith(older).asIs, true);
  const theirs = { ...e, paid_by: FRIEND };
  assert.equal(view(one, [theirs], links).ledgers.get(H)!.owed, 12000); // the payer was changed: what was said no longer counts
});

test('cards: a shared repeat goes on its card from the month it was set on, whoever logs it', () => {
  const R = uid(901);
  const cards = setRepeatPay(setRepeatPay(one, R, '2027-01', H, NOW), R, '2027-03', null, NOW);
  assert.equal(repeatPaidWith(cards, R, '2026-12'), null);
  assert.equal((repeatPaidWith(cards, R, '2027-02') as Card).id, H);
  assert.equal(repeatPaidWith(cards, R, '2027-04'), 'bank');
  const log = (month: string, o: Partial<Entry> = {}) => byFriend({ amount: 15000, entry_date: `${month}-01`, repeat_id: R, repeat_month: month, ...o });
  const jan = log('2027-01');
  const dec = log('2026-12', { entry_date: '2026-12-05' });
  const own = log('2027-02', { owner_id: ME });
  const v = view(cards, [jan, dec, own], {}, '2027-02-20');
  assert.equal(v.paidWith(jan).card?.id, H);
  assert.equal(v.paidWith(dec).waiting, true);
  assert.equal(v.paidWith(own).card?.id, H);
  const links = setLink({}, own.id, { how: 'UPI' }, NOW); // "I paid with" of one logged from a repeat, also by oneself
  assert.equal(view(cards, [own], links).paidWith(own).method, 'UPI');
});

test('cards: leaving a group keeps what was owed for what a friend had added', () => {
  const e = byFriend({ amount: 8000, entry_date: '2026-12-06' });
  let links = setLink({}, e.id, { how: 'Card', card: H }, NOW);
  const src = { cards: one, links, entries: [e], me: ME, today: '2026-12-20' };
  for (const k of keptCopies(src)) links = setLink(links, k.id, k.patch, NOW);
  assert.deepEqual([links[e.id]!.amount, links[e.id]!.day], [8000, '2026-12-06']);
  assert.deepEqual(keptCopies({ ...src, links }), []);
  assert.equal(view(one, [], links).ledgers.get(H)!.owed, 20000);
  const deleted = { ...e, deleted_at: NOW };
  assert.equal(view(one, [deleted], links).ledgers.get(H)!.owed, 12000); // deleted in the group, and still on the device
  assert.deepEqual(keptCopies({ ...src, links, entries: [deleted] }), [{ id: e.id, patch: { amount: null, day: null } }]);
});

// ---------------------------------------------------------------- the bill as money moved
const bill = (o: Partial<Entry> & { amount: number; entry_date: string }) => entry({ category: BILL_CATEGORY, method: 'UPI', ...o });

test('cards: a purchase and its bill count once', () => {
  const buy = entry({ amount: 3000, entry_date: '2026-12-05', method: 'Card' });
  const pay = bill({ amount: 9000, entry_date: '2026-12-12' });
  const v = view(one, [buy, pay]);
  assert.equal(budgetEntries(withoutBills([buy, pay], v), ME).reduce((a, e) => a + e.amount, 0), 3000);
  assert.equal(movedToCards([buy, pay], v, '2026-12'), 9000);
  assert.equal(v.billTo.get(pay.id)?.id, H);
  const over = bill({ amount: 16000, entry_date: '2026-12-13' });
  const w = view(one, [buy, over]);
  assert.equal(withoutBills([over], w)[0]!.amount, 1000);
});

test('cards: only the person\'s own private payment, after the set-up and not from a credit card, is a bill payment', () => {
  const no = [
    bill({ amount: 100, entry_date: '2026-11-30' }),
    bill({ amount: 100, entry_date: '2026-12-05', group_id: GROUP, paid_by: ME, shares: { [ME]: 100 } }),
    bill({ amount: 100, entry_date: '2026-12-05', share_of: uid(1) }),
    bill({ amount: 100, entry_date: '2026-12-05', kind: 'in' }),
    bill({ amount: 100, entry_date: '2026-12-05', category: 'Bills' }),
    bill({ amount: 100, entry_date: '2026-12-05', deleted_at: NOW }),
  ];
  assert.equal(view(one, no).billTo.size, 0);
  const onCard = bill({ amount: 100, entry_date: '2026-12-05', method: 'Card' });
  assert.equal(view(one, [onCard], setLink({}, onCard.id, { card: H }, NOW)).billTo.size, 0); // paid with a credit card: a purchase on it
  assert.equal(view(one, [bill({ amount: 100, entry_date: '2026-12-05', category: 'credit  CARD bill' })]).billTo.size, 1);
});

test('cards: a bill names its card, or its category does, or it pays the main one', () => {
  const two = add(one, { name: 'ICICI', owed: 5000, bill: 5000, cats: ['ICICI bill'] }, I);
  const a = bill({ amount: 10, entry_date: '2026-12-05' });
  const b = bill({ amount: 10, entry_date: '2026-12-05', category: 'ICICI bill' });
  const c = bill({ amount: 10, entry_date: '2026-12-05' });
  const v = view(two, [a, b, c], setLink({}, c.id, { to_card: I }, NOW));
  assert.deepEqual([a, b, c].map((e) => v.billTo.get(e.id)?.id), [H, I, I]);
  assert.equal(billCardOf(two, 'Bills', '2026-12-05'), null);
  assert.equal(isBillCategory(two, 'icici BILL'), true);
  assert.equal(isBillCategory({}, BILL_CATEGORY), false);
});

test('cards: money back on a card lowers what is owed; a bill somebody else paid does too', () => {
  const back = entry({ amount: 2000, entry_date: '2026-12-08', kind: 'in', category: 'Refund', method: 'Card' });
  const links = setLink({}, back.id, { card: H }, NOW);
  assert.equal(view(one, [back], links).ledgers.get(H)!.owed, 10000);
  assert.equal(view(one, [back]).ledgers.get(H)!.owed, 12000); // no card named: it lands where money received does
  const r = addFix(one, { card: H, day: '2026-12-09', amount: 4000, what: 'paid', entry: null }, '2026-12-09T06:00:00.000Z', uid(77));
  assert.ok(r.ok);
  assert.equal(view(r.cards, []).ledgers.get(H)!.owed, 8000);
});

test('cards: bills to show, the oldest due first', () => {
  const two = add(one, { name: 'ICICI', owed: 3400, bill: 3400, dueDay: 3 }, I);
  const v = view(two, [], {}, '2026-12-12');
  assert.deepEqual(dueBills(two, v, '2026-12-15').map((b) => [b.card.n, b.left, b.due, b.overdue]), [['ICICI', 3400, '2026-12-03', true], ['HDFC', 9000, '2026-12-15', false]]);
  assert.equal(dueBills(two, v, '2026-12-14').length, 1);
});

// ---------------------------------------------------------------- net worth
const item = (id: string, s: 'a' | 'd', c: string, a: number, w?: Record<string, unknown>) =>
  ({ id, k: 'w', n: id, s, c, a, e: 0, r: 0, m: 0, d: '2026-12-01', p: null, pd: '', x: 0, t: NOW, ...(w ? { w: { on: 1, at: NOW, ck: '2026-12-01', cat: [], ...w } } : {}) });
const goals = (linked = true): Goals => ({ bank: item('bank', 'a', 'liquid', 50000, { pay: ['UPI'], inc: 1 }), cc: item('cc', 'd', 'card', 999, linked ? { pay: ['Card'], cat: ['HDFC bill'] } : undefined) }) as unknown as Goals;
const NET = add({}, { account: 'cc', cats: ['HDFC bill'] }, H);

test('cards and net worth: the card\'s figure is its ledger, and a bill moves money without changing net worth', () => {
  const buy = entry({ amount: 3000, entry_date: '2026-12-05', method: 'Card' });
  const pay = bill({ amount: 9000, entry_date: '2026-12-12', category: 'HDFC bill' });
  const es = [buy, pay];
  const v = view(NET, es);
  const at = (list: Entry[]) => { const w = workAccounts(goals(), list, ME, '2026-12-31', [], { cards: NET, view: view(NET, list) }); return [w.bank!.value, w.cc!.value]; };
  assert.deepEqual(at([]), [50000, 12000]);
  assert.deepEqual(at([buy]), [50000, 15000]);
  assert.deepEqual(at(es), [41000, 6000]);
  const why = whyItMoved(goals(), es, ME, 0, '2026-11-30', '2026-12-31', { cards: NET, view: v });
  assert.deepEqual([why.saved, why.moved], [-3000, [{ name: 'cc', amount: 9000 }]]);
  const w = workAccounts(goals(false), es, ME, '2026-12-31', [], { cards: NET, view: v });
  assert.equal(w.cc!.value, 6000); // also when the item had no settings of its own
  assert.deepEqual(checkInAsks(goals(false), w, '2026-12-31').map((a) => a.id), ['bank']);
});

test('cards and net worth: paying more than was owed is spending there too', () => {
  const pay = bill({ amount: 14000, entry_date: '2026-12-12' });
  const v = view(NET, [pay]);
  const w = workAccounts(goals(), [pay], ME, '2026-12-31', [], { cards: NET, view: v });
  assert.deepEqual([w.bank!.value, w.cc!.value], [36000, 0]);
  const why = whyItMoved(goals(), [pay], ME, 0, '2026-11-30', '2026-12-31', { cards: NET, view: v });
  assert.deepEqual([why.saved, why.moved[0]!.amount], [-2000, 12000]);
});

test('cards and net worth: a debit card takes from its bank, waiting expenses from the bank, money back goes on the card', () => {
  const cards = add(NET, { name: 'SBI', kind: 'd', account: 'sbi' }, D);
  const g = { ...goals(), sbi: item('sbi', 'a', 'liquid', 1000, { pay: ['Cash'] }) } as unknown as Goals;
  const debit = entry({ amount: 400, entry_date: '2026-12-05', method: 'Card' });
  const wait = byFriend({ amount: 600, entry_date: '2026-12-06', method: 'Cash' });
  const back = entry({ amount: 500, entry_date: '2026-12-07', kind: 'in', category: 'Refund', method: 'Card' });
  let links = setLink({}, debit.id, { card: D }, NOW);
  links = setLink(links, back.id, { card: H }, NOW);
  const es = [debit, wait, back];
  const w = workAccounts(g, es, ME, '2026-12-31', [], { cards, view: view(cards, es, links) });
  assert.deepEqual([w.sbi!.value, w.bank!.value, w.cc!.value], [600, 49400, 11500]);
});

test('cards and net worth: a debit card whose bank was removed from net worth takes from the usual account', () => {
  const cards = add(NET, { name: 'Spare debit', kind: 'd', account: 'gone' }, D);
  const g = { ...goals(), gone: { ...item('gone', 'a', 'liquid', 1000, { pay: ['Cash'] }), x: 1 } } as unknown as Goals;
  const debit = entry({ amount: 400, entry_date: '2026-12-05', method: 'Card' });
  const links = setLink({}, debit.id, { card: D }, NOW);
  const w = workAccounts(g, [debit], ME, '2026-12-31', [], { cards, view: view(cards, [debit], links) });
  assert.equal(w.bank!.value, 49600); // as a debit card with no bank named
  assert.equal(w.bank!.flows[0]!.kind, 'spent');
});

test('cards and net worth: the bill of a card whose line was removed is spending, not money moved to a line with no name', () => {
  const cards = add({}, { name: 'Everyday', account: 'cc', cats: ['Everyday bill'] }, H);
  const g = { ...goals(), cc: { ...item('cc', 'd', 'card', 999), x: 1 } } as unknown as Goals;
  const pay = bill({ amount: 9000, entry_date: '2026-12-12', category: 'Everyday bill' });
  const v = view(cards, [pay]);
  const why = whyItMoved(g, [pay], ME, 0, '2026-11-30', '2026-12-31', { cards, view: v });
  assert.deepEqual([why.saved, why.moved], [-9000, []]);
  const w = workAccounts(g, [pay], ME, '2026-12-31', [], { cards, view: v });
  assert.deepEqual([w.bank!.value, w.bank!.flows[0]!.kind, w.bank!.flows[0]!.with], [41000, 'spent', null]);
});

test('cards and net worth: nothing already logged moves, also when Card was on the bank', () => {
  const g = { bank: item('bank', 'a', 'liquid', 50000, { pay: ['UPI', 'Card'] }) } as unknown as Goals;
  (g.bank as unknown as { d: string }).d = '2026-11-15';
  const e = entry({ amount: 6000, entry_date: '2026-11-20', method: 'Card' });
  const before = workAccounts(g, [e], ME, '2026-12-31').bank!.value;
  assert.equal(workAccounts(g, [e], ME, '2026-12-31', [], { cards: one, view: view(one, [e]) }).bank!.value, before);
});

// ---------------------------------------------------------------- what is kept
test('cards: names, days and amounts are checked', () => {
  const bad = (o: Partial<CardInput>) => { const r = addCard(one, { ...base, name: 'New', ...o }, '2026-12-01', NOW); return r.ok ? '' : r.error; };
  assert.match(bad({ name: '  ' }), /name/);
  assert.match(bad({ name: 'hdfc' }), /Another card/);
  assert.match(bad({ statementDay: 0 }), /between 1 and 31/);
  assert.match(bad({ owed: 10, bill: 11 }), /last bill/);
  assert.match(bad({ owed: 1.234 }), /two decimals/);
  assert.equal(bad({ kind: 'd', statementDay: 0 }), '');
});

test('cards: the first credit card is main; one no longer used hands over and cannot be picked', () => {
  const debit = add({}, { kind: 'd' }, D);
  assert.equal(mainCard(debit), null);
  const two = add(one, { name: 'ICICI' }, I);
  assert.equal(mainCard(two)?.id, H);
  const off = setCardOff(two, H, true, '2026-12-10', '2026-12-10T06:00:00.000Z');
  assert.equal(mainCard(off)?.id, I);
  assert.deepEqual(usableCards(off, 'c').map((c) => c.id), [I]);
  assert.equal(usableCards(setCardOff(off, H, false, '2026-12-11', '2026-12-11T06:00:00.000Z'), 'c').length, 2);
  assert.equal(usableCards(removeCard(two, I, '2026-12-10T06:00:00.000Z')).length, 1);
});

test('cards: the opening bill can be put right, and adds nothing to spending', () => {
  const c = card(setOpening(one, H, 9500, '2026-12-03T06:00:00.000Z'));
  assert.deepEqual([c.b, c.o], [9500, 12500]);
});

test('cards: two devices merge item by item; what is malformed is dropped', () => {
  const a = setRepeatPay(one, uid(1), '2027-01', H, NOW);
  const b = setRecurCard(one, uid(2), H, NOW);
  const m = mergeCards(a, b);
  assert.equal(Object.keys(m).length, 4);
  assert.equal(recurCard(m, uid(2))?.id, H);
  assert.ok(sameCards(m, cleanCards(JSON.parse(JSON.stringify(m)))));
  assert.ok(!sameCards(m, a));
  const broken = { ...m, [H]: { ...card(one), days: [] }, zz: { k: 'card', id: 'zz', x: 0, t: NOW }, __proto__: { k: 'main' } };
  assert.equal(Object.hasOwn(cleanCards(broken), H), false);
  assert.deepEqual(cleanCards(null), {});
});

test('card rows: the later change wins, sent rows are clean, new ids follow a restore', () => {
  const id = uid(5);
  const a = setLink({}, id, { card: H }, '2026-12-01T00:00:00.000Z');
  assert.equal(setLink(a, id, { card: H }, '2026-12-02T00:00:00.000Z'), a);
  const b = setLink(a, id, { card: I }, '2026-11-01T00:00:00.000Z'); // a clock behind
  assert.ok(b[id]!.updated_at > a[id]!.updated_at);
  assert.equal(mergeLinks(a, [{ ...b[id]!, dirty: 0 }])[id]!.card, I);
  assert.equal(mergeLinks(b, [{ ...a[id]!, dirty: 0 }])[id]!.card, I);
  assert.equal(markSent(b, [a[id]!])[id]!.dirty, 1);
  assert.equal(markSent(b, [b[id]!])[id]!.dirty, 0);
  assert.equal(restoreLink(b, id, a[id], NOW)[id]!.card, H);
  assert.equal(restoreLink(b, id, undefined, NOW)[id]!.card, null);
  const moved = rekeyLinks(setLink(b, id, { amount: 5, day: '2026-12-01' }, NOW), new Map([[id, uid(6)]]));
  assert.deepEqual([moved[id], moved[uid(6)]!.card, moved[uid(6)]!.amount], [undefined, I, null]);
  assert.deepEqual(Object.keys(cleanLinks({ a: { ...b[id] }, b: { id: 'x' }, c: { ...b[id], id: uid(9), how: 'Cheque' } })), [id]);
});

test('cards: the four rules, one function', () => {
  const e = entry({ amount: 10, entry_date: '2026-12-05' });
  assert.equal(paidWith({ cards: one, links: {}, entries: [e], me: ME, today: '2026-12-05' }, e).asIs, true);
});

// ---------------------------------------------------------------- what the code review found
test('cards: a bill that says only Card (an older device, a repeat) left the bank and pays the card', () => {
  const e = bill({ amount: 9000, entry_date: '2026-12-12', method: 'Card', category: 'HDFC bill' });
  const v = view(NET, [e]);
  assert.deepEqual([v.billTo.get(e.id)?.id, v.ledgers.get(H)!.owed, withoutBills([e], v).length], [H, 3000, 0]);
  const w = workAccounts(goals(), [e], ME, '2026-12-31', [], { cards: NET, view: v });
  assert.deepEqual([w.bank!.value, w.cc!.value], [41000, 3000]);
});

test('cards: removing the main card by mistake hands over, and the bills of the others still count', () => {
  const two = add(add({}, { name: 'Wrong', owed: 0, bill: 0 }, I), {}, H);
  assert.equal(mainCard(two)?.id, I);
  const left = removeCard(two, I, '2026-12-02T06:00:00.000Z');
  assert.equal(mainOn(left, '2026-12-01')?.id, H);
  const pay = bill({ amount: 9000, entry_date: '2026-12-12' });
  assert.equal(view(left, [pay]).ledgers.get(H)!.owed, 3000);
  const alone = { ...left };
  for (const k of Object.keys(alone)) if (k.startsWith('main:')) delete alone[k]; // even with no main card at all, a named one is paid
  assert.equal(view(alone, [pay], setLink({}, pay.id, { to_card: H }, NOW)).ledgers.get(H)!.owed, 3000);
});

test('cards: what was moved to the next bill is not on the statement that is checked', () => {
  const buy = ev('2026-12-25', 'buy', 800, { bill: '2027-01-25' });
  assert.equal(owedOn(card(one), [ev('2026-12-15', 'pay', 9000), buy], '2026-12-25'), 3000);
});

test('cards: a purchase moved on another card lands on a real statement of this one', () => {
  const l = ledgerOf(card(add({}, { owed: 0, bill: 0, statementDay: 10 }, H)), [ev('2026-12-24', 'buy', 800, { bill: '2027-01-25' })], '2027-01-20');
  assert.deepEqual([l.bills.length, l.next.statement, l.next.left], [0, '2027-02-10', 800]);
});

test('cards: a statement day typed wrong and put right the same day moves the opening bill too', () => {
  const wrong = add({}, { statementDay: 5 }, H);
  const r = editCard(wrong, H, { name: 'HDFC', statementDay: 25, dueDay: 15, account: null }, '2026-12-01', '2026-12-01T07:00:00.000Z');
  assert.ok(r.ok);
  assert.deepEqual(told([], '2026-12-02', card(r.cards)), { owed: 12000, pay: ['9000 2026-12-15'], next: 3000 });
});

test('cards: leaving a group changes nothing for what was bought before the set-up that same day', () => {
  const e = byFriend({ amount: 2000, entry_date: '2026-12-01', created_at: '2026-12-01T03:00:00.000Z' });
  const links = setLink({}, e.id, { how: 'Card', card: H }, '2026-12-02T00:00:00.000Z');
  assert.equal(view(one, [e], links).ledgers.get(H)!.owed, 12000);
  assert.deepEqual(keptCopies({ cards: one, links, entries: [e], me: ME, today: '2026-12-02' }), []);
  assert.equal(view(one, [], links).ledgers.get(H)!.owed, 12000);
});

test('card rows: what the app keeps by itself never wins over what the person chose elsewhere', () => {
  const id = uid(31);
  const start = setLink({}, id, { how: 'Card', card: H, amount: 10, day: '2026-12-02' }, '2026-12-02T09:00:00.000Z');
  const chosen = setLink(start, id, { how: 'UPI', card: null, amount: null, day: null }, '2026-12-02T10:00:00.000Z');
  const auto = keepLink(start, id, { amount: 12 }); // written at 12:00 on the other device
  assert.equal(mergeLinks(auto, [chosen[id]!])[id]!.how, 'UPI');
  assert.equal(mergeLinks(chosen, [auto[id]!])[id]!.how, 'UPI');
  assert.equal(keepLink(start, id, { amount: 10 }), start);
});

test('cards and net worth: a card is the line it has already, never a second one', () => {
  const g = (...names: string[]) => Object.fromEntries(names.map((n, i) => [`w${i}`, item(n, 'd', 'card', 5)])) as unknown as Goals;
  assert.equal(itemFor(one, H, g('My card'))?.n, 'My card');
  assert.equal(itemFor(one, H, g('ICICI', 'hdfc'))?.n, 'hdfc');
  assert.equal(itemFor(one, H, g('ICICI', 'Axis')), null);
  assert.equal(itemFor(add(one, { name: 'ICICI' }, I), H, g('My card')), null); // two cards have none: which one it is cannot be told
  assert.equal(itemFor(add(one, { name: 'ICICI', account: 'ICICI' }, I), H, g('ICICI')), null);
  const r = editCard(one, H, { name: 'HDFC', statementDay: 25, dueDay: 15, account: 'cc', cats: ['HDFC bill', BILL_CATEGORY] }, '2026-12-01', '2026-12-01T07:00:00.000Z');
  assert.ok(r.ok && card(r.cards).cats.join() === 'HDFC bill');
});

// ---------------------------------------------------------------- found by breaking the rules one by one
test('cards: the due day itself is not overdue, the day after is', () => {
  assert.deepEqual(told([], '2026-12-15').pay, ['9000 2026-12-15']);
  assert.deepEqual(told([], '2026-12-16').pay, ['9000 2026-12-15 overdue']);
});

test('cards: within a bill what was owed at the set-up is paid first', () => {
  const c = card(add({}, { owed: 3000, bill: 0, logged: false }, H));
  assert.deepEqual([...spentOnBills(c, [ev('2026-12-05', 'buy', 1000), ev('2026-12-20', 'pay', 2000)]).values()], [2000]);
});

test('cards: a bill of before the set-up is spending, also when it names the card', () => {
  const e = bill({ amount: 100, entry_date: '2026-11-30' });
  assert.equal(view(one, [e], setLink({}, e.id, { to_card: H }, NOW)).billTo.size, 0);
});

test('cards: a repeat logged with a way of paying on it keeps that one', () => {
  const R = uid(902);
  const e = entry({ amount: 10, entry_date: '2027-01-01', owner_id: ME, method: 'UPI', group_id: GROUP, paid_by: ME, shares: { [ME]: 10 }, repeat_id: R, repeat_month: '2027-01' });
  assert.equal(view(setRepeatPay(one, R, '2027-01', H, NOW), [e]).paidWith(e).method, 'UPI');
});

test('cards: a friend changing the amount updates the kept copy; one by repeat is kept with its card', () => {
  const e = byFriend({ amount: 8000, entry_date: '2026-12-06' });
  const links = setLink({}, e.id, { how: 'Card', card: H, amount: 7000, day: '2026-12-06' }, NOW);
  assert.deepEqual(keptCopies({ cards: one, links, entries: [e], me: ME, today: '2026-12-20' })[0]!.patch.amount, 8000);
  const R = uid(903);
  const logged = byFriend({ amount: 500, entry_date: '2027-01-01', repeat_id: R, repeat_month: '2027-01' });
  const cards = setRepeatPay(one, R, '2027-01', H, NOW);
  assert.deepEqual(keptCopies({ cards, links: {}, entries: [logged], me: ME, today: '2027-01-02' }), [{ id: logged.id, patch: { how: 'Card', card: H, amount: 500, day: '2027-01-01' } }]);
});

test('cards: a correction that added an expense does not lower the card by itself', () => {
  const r = addFix(one, { card: H, day: '2026-12-25', amount: 500, what: 'fee', entry: uid(1) }, '2026-12-26T06:00:00.000Z', uid(78));
  assert.ok(r.ok);
  assert.equal(view(r.cards, []).ledgers.get(H)!.owed, 12000);
});

test('cards: "today\'s statement" counts only on a statement day; days changed later leave older statements alone', () => {
  assert.equal(card(add({}, { billToday: true }, H)).op, '2026-11-25');
  const r = editCard(one, H, { name: 'HDFC', statementDay: 5, dueDay: 20, account: null }, '2027-01-10', '2027-01-10T06:00:00.000Z');
  assert.ok(r.ok);
  assert.equal(card(r.cards).days[1]!.f, '2027-01-26');
});

test('cards: an older copy of an item never wins, and one with no time is dropped', () => {
  const newer = { ...one, [H]: { ...card(one), n: 'New name', t: '2026-12-05T00:00:00.000Z' } };
  assert.equal(card(mergeCards(one, newer)).n, 'New name');
  assert.equal(card(mergeCards(newer, one)).n, 'New name');
  assert.equal(Object.hasOwn(cleanCards({ ...one, [H]: { ...card(one), t: 'x' } }), H), false);
});

test('cards and net worth: a shared bill is no bill: it is spending, and leaves the card\'s figure alone', () => {
  const e = bill({ amount: 900, entry_date: '2026-12-12', category: 'HDFC bill', group_id: GROUP, paid_by: ME, shares: { [ME]: 900 } });
  const v = view(NET, [e]);
  const w = workAccounts(goals(), [e], ME, '2026-12-31', [], { cards: NET, view: v });
  assert.deepEqual([w.bank!.value, w.cc!.value, w.cc!.card], [49100, 12000, H]);
  const why = whyItMoved(goals(), [e], ME, 0, '2026-11-30', '2026-12-31', { cards: NET, view: v });
  assert.deepEqual([why.saved, why.moved], [-900, []]);
});

test('cards and net worth: a credit card with no line there takes nothing from the bank', () => {
  const e = entry({ amount: 400, entry_date: '2026-12-05', method: 'Card' });
  assert.equal(workAccounts(goals(), [e], ME, '2026-12-31', [], { cards: one, view: view(one, [e]) }).bank!.value, 50000);
});

// ---------------------------------------------------------------- found in the second review
test('cards: a younger card with the same bill category never takes over what was paid before it', () => {
  const r = editCard(one, H, { name: 'HDFC', statementDay: 25, dueDay: 15, account: 'b', cats: ['HDFC bill'] }, '2026-12-01', '2026-12-01T07:00:00.000Z');
  assert.ok(r.ok);
  const two = add(r.cards, { name: 'ICICI', account: 'a', cats: ['HDFC bill'] }, I);
  assert.equal(billCardOf(two, 'HDFC bill', '2026-12-05')!.id, H);
  assert.equal(two[H], r.cards[H]); // and the older card's row is not touched
});
