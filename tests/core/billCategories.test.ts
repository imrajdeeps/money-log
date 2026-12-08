// 2.4.2: a card's bill logged under a category of the person's own (copied from its line in net worth) can be taken off, and only categories
// named as a bill come along without asking. The owner's case: Eating out had been ticked on the card's line, so every dinner paid by UPI
// or cash counted as paying the card, and a dinner by credit card could not be saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCard, editCard, isBillCategory, namesCard, removeBillCategory } from '../../src/core/cards.ts';
import type { Card, Cards } from '../../src/core/cards.ts';
import { cardView, withoutBillCategory, withoutBills } from '../../src/core/cardView.ts';
import type { Entry } from '../../src/core/logic.ts';
import { payProblem } from '../../src/features/payments/payChoice.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(900);
const CARD = U(1);
const NOW = '2026-12-01T10:00:00.000Z';
const make = (cats: string[]): Cards => {
  const r = addCard({}, { name: 'Bank card', kind: 'c', statementDay: 25, dueDay: 15, owed: 5000, bill: 0, billToday: false, logged: true, account: null, cats, main: true }, '2026-12-01', NOW, CARD);
  if (!r.ok) throw new Error(r.error);
  return r.cards;
};
let n = 0;
const dinner = (amount: number, method: Entry['method'], date: string): Entry => ({
  id: U(100 + ++n), entry_date: date, category: 'Eating out', amount, note: 'Dinner', method, created_at: `${date}T12:00:00.000Z`, updated_at: `${date}T12:00:00.000Z`,
  deleted_at: null, owner_id: ME, group_id: null, paid_by: null, shares: null, share_of: null, kind: 'out', synced_at: null, exported_at: null,
} as unknown as Entry);
const view = (cards: Cards, entries: Entry[]) => cardView({ cards, links: {}, entries, me: ME, today: '2026-12-09' });

test('with Eating out among its bill categories, dinners paid by UPI or cash count as paying the card', () => {
  const cards = make(['Eating out']);
  const entries = [dinner(200, 'UPI', '2026-12-05'), dinner(450, 'Cash', '2026-12-06')];
  const v = view(cards, entries);
  assert.equal(isBillCategory(cards, 'Eating out'), true);
  assert.equal(v.billTo.size, 2);
  assert.deepEqual(withoutBills(entries, v), [], 'not spending');
  assert.equal(v.ledgers.get(CARD)?.owed, 4350);
});

test('taking it off makes them spending again and puts back what the card owes; the built-in category cannot be taken off', () => {
  const cards = make(['Eating out', 'HDFC bill']);
  const entries = [dinner(200, 'UPI', '2026-12-05'), dinner(450, 'Cash', '2026-12-06')];
  const off = removeBillCategory(cards, 'eating out', '2026-12-09T10:00:00.000Z');
  const v = view(off, entries);
  assert.equal(isBillCategory(off, 'Eating out'), false);
  assert.equal(isBillCategory(off, 'HDFC bill'), true, 'the others stay');
  assert.equal(v.billTo.size, 0);
  assert.equal(withoutBills(entries, v).length, 2);
  assert.equal(v.ledgers.get(CARD)?.owed, 5000);
  assert.ok(off[CARD]!.t > cards[CARD]!.t, 'changed, so it syncs');
  assert.equal(removeBillCategory(off, 'Credit card bill', NOW), off);
  assert.equal(removeBillCategory(off, 'Eating out', NOW), off, 'nothing to take off: nothing written');
});

test('only a category that names the card comes along from net worth without asking', () => {
  const names = (c: string) => namesCard(c, 'HDFC Regalia credit card');
  assert.deepEqual(['HDFC bill', 'Regalia', 'Credit card payment', 'Eating out', 'Phone bill', 'Electricity bill', 'Gift card', 'Bills', 'Card'].filter(names), ['HDFC bill', 'Regalia', 'Credit card payment']);
});

test('saving such a category by credit card says which card counts it and how to stop it', () => {
  const cards = make(['Eating out']);
  const save = (category: string) => payProblem(cards, { choice: { method: 'Card', card: CARD }, kind: 'out', category, date: '2026-12-09', private: true, mine: true, billTo: null });
  assert.match(save('Eating out') ?? '', /Eating out counts as paying the Bank card bill.*Not a bill/);
  assert.match(save('Credit card bill') ?? '', /A card bill cannot be paid from a credit card/);
  assert.equal(save('Groceries'), null);
  assert.equal(payProblem(removeBillCategory(cards, 'Eating out', NOW), { choice: { method: 'Card', card: CARD }, kind: 'out', category: 'Eating out', date: '2026-12-09', private: true, mine: true, billTo: null }), null, 'taken off: it saves');
});

const two = (): Cards => {
  const gold = U(2);
  let r = addCard({}, { name: 'Blue card', kind: 'c', statementDay: 25, dueDay: 15, owed: 5000, bill: 0, billToday: false, logged: true, account: null, cats: ['Eating out'], main: true }, '2026-12-01', NOW, CARD);
  if (!r.ok) throw new Error(r.error);
  r = addCard(r.cards, { name: 'Gold card', kind: 'c', statementDay: 5, dueDay: 25, owed: 5000, bill: 0, billToday: false, logged: true, account: null, cats: ['Eating out', 'Gold bill'], main: false }, '2026-12-01', '2026-12-01T10:00:01.000Z', gold);
  if (!r.ok) throw new Error(r.error);
  return r.cards;
};

test('a category is one card’s bill only: a second card does not take it, and taking it off takes it off every card', () => {
  const cards = two();
  const catsOf = (c: Cards, id: string) => (c[id] as Card).cats;
  assert.deepEqual(catsOf(cards, CARD), ['Eating out']);
  assert.deepEqual(catsOf(cards, U(2)), ['Gold bill'], 'Eating out is the Blue card’s already');
  // a card from before 2.4.2 that has it too (two cards holding it), taken off on one: no payment may move to the other
  const both: Cards = { ...cards, [U(2)]: { ...(cards[U(2)] as Card), cats: ['Eating out', 'Gold bill'] } };
  const entries = [dinner(200, 'UPI', '2026-12-05'), dinner(450, 'UPI', '2026-12-06')];
  const off = removeBillCategory(both, 'Eating out', NOW);
  const v = view(off, entries);
  assert.equal(v.billTo.size, 0);
  assert.deepEqual([v.ledgers.get(CARD)?.owed, v.ledgers.get(U(2))?.owed], [5000, 5000]);
  assert.deepEqual(catsOf(off, U(2)), ['Gold bill']);
});

test('changing a card’s line with the categories chosen replaces its own, so one unticked does not come back', () => {
  const cards = make(['Eating out']);
  const r = editCard(cards, CARD, { name: 'Bank card', statementDay: 25, dueDay: 15, account: U(50), cats: ['Bank bill'], replaceCats: true }, '2026-12-09', NOW);
  assert.ok(r.ok);
  assert.deepEqual(r.ok && (r.cards[CARD] as Card).cats, ['Bank bill']);
  const merged = editCard(cards, CARD, { name: 'Bank card', statementDay: 25, dueDay: 15, account: U(50), cats: ['Bank bill'] }, '2026-12-09', NOW);
  assert.deepEqual(merged.ok && (merged.cards[CARD] as Card).cats, ['Eating out', 'Bank bill'], 'without the choice it adds, as before');
});

test('what the question says matches what happens, also for a payment above what was owed and one that said Card and named none', () => {
  const cards = make(['Eating out']);
  const entries = [dinner(6000, 'UPI', '2026-12-05'), dinner(300, 'Card', '2026-12-06')];
  const s = { cards, links: {}, entries, me: ME, today: '2026-12-09' };
  const before = cardView(s);
  const w = withoutBillCategory(s, before, 'Eating out', NOW);
  const after = cardView({ ...s, cards: removeBillCategory(cards, 'Eating out', NOW) });
  assert.equal(w.n, 2);
  const spent = (v: typeof before) => withoutBills(entries, v).reduce((a, e) => a + e.amount, 0); // what counts as spending (the part above what was owed included)
  assert.equal(w.spending, spent(after) - spent(before), 'only what was not counted already');
  assert.deepEqual(w.owed.map((o) => [o.before, o.after]), [[before.ledgers.get(CARD)!.owed, after.ledgers.get(CARD)!.owed]]);
});

test('before the card was set up a category of the person’s own is not its bill, so a credit card payment then is not refused', () => {
  const cards = make(['Eating out']);
  const save = (date: string) => payProblem(cards, { choice: { method: 'Card', card: CARD }, kind: 'out', category: 'Eating out', date, private: true, mine: true, billTo: null });
  assert.equal(save('2026-11-20'), null);
  assert.notEqual(save('2026-12-02'), null);
});
