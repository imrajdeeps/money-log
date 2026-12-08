// 2.4.2: a card's bill logged under a category of the person's own (copied from its line in net worth) can be taken off, and only categories
// named as a bill come along without asking. The owner's case: Eating out had been ticked on the card's line, so every dinner paid by UPI
// or cash counted as paying the card, and a dinner by credit card could not be saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCard, isBillCategory, looksLikeBill, removeBillCategory } from '../../src/core/cards.ts';
import type { Cards } from '../../src/core/cards.ts';
import { cardView, withoutBills } from '../../src/core/cardView.ts';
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
  const off = removeBillCategory(cards, CARD, 'eating out', '2026-12-09T10:00:00.000Z');
  const v = view(off, entries);
  assert.equal(isBillCategory(off, 'Eating out'), false);
  assert.equal(isBillCategory(off, 'HDFC bill'), true, 'the others stay');
  assert.equal(v.billTo.size, 0);
  assert.equal(withoutBills(entries, v).length, 2);
  assert.equal(v.ledgers.get(CARD)?.owed, 5000);
  assert.ok(off[CARD]!.t > cards[CARD]!.t, 'changed, so it syncs');
  assert.equal(removeBillCategory(off, CARD, 'Credit card bill', NOW), off);
  assert.equal(removeBillCategory(off, CARD, 'Eating out', NOW), off, 'nothing to take off: nothing written');
  assert.equal(removeBillCategory(off, U(2), 'HDFC bill', NOW), off, 'no such card');
});

test('only a category named as a card or a bill comes along from net worth without asking', () => {
  assert.deepEqual(['HDFC bill', 'ICICI card', 'Eating out', 'Bills', 'Cardamom', 'Credit card payment'].filter(looksLikeBill), ['HDFC bill', 'ICICI card', 'Credit card payment']);
});

test('saving such a category by credit card says which card counts it and how to stop it', () => {
  const cards = make(['Eating out']);
  const save = (category: string) => payProblem(cards, { choice: { method: 'Card', card: CARD }, kind: 'out', category, date: '2026-12-09', private: true, mine: true, billTo: null });
  assert.match(save('Eating out') ?? '', /Eating out counts as paying the Bank card bill.*Not a bill/);
  assert.match(save('Credit card bill') ?? '', /A card bill cannot be paid from a credit card/);
  assert.equal(save('Groceries'), null);
  assert.equal(payProblem(removeBillCategory(cards, CARD, 'Eating out', NOW), { choice: { method: 'Card', card: CARD }, kind: 'out', category: 'Eating out', date: '2026-12-09', private: true, mine: true, billTo: null }), null, 'taken off: it saves');
});
