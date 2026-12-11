import test from 'node:test';
import assert from 'node:assert/strict';
import { BILL_CATEGORY, addCard, setCardOff } from '../../../src/core/cards.ts';
import type { CardInput, Cards } from '../../../src/core/cards.ts';
import { billDefault, cardChoices, choiceFor, firstCard, isBill, kindOf, linkFor, messageMethod, named, payKinds, payProblem, pickKind } from '../../../src/features/payments/payChoice.ts';
import { parseMessage } from '../../../src/features/payments/smsParse.ts';
import { readBatch } from '../../../src/features/payments/batch.ts';
import { parseQuickLine } from '../../../src/features/payments/quickLine.ts';
import { buildNotices } from '../../../src/core/notifications.ts';
import type { NoticeInput } from '../../../src/core/notifications.ts';
import { cardOf } from '../../../src/core/cards.ts';
import { upcomingThisMonth } from '../../../src/features/home/dashboard.ts';

const H = '44444444-4444-4444-8444-444444444444';
const I = '55555555-5555-4555-8555-555555555555';
const D = '66666666-6666-4666-8666-666666666666';
const NOW = '2026-12-01T06:00:00.000Z';
const add = (cards: Cards, o: Partial<CardInput>, id: string): Cards => {
  const r = addCard(cards, { name: 'HDFC Regalia', kind: 'c', statementDay: 25, dueDay: 15, owed: 0, bill: 0, billToday: false, logged: true, account: null, cats: [], main: false, ...o }, '2026-12-01', NOW, id);
  assert.ok(r.ok);
  return r.cards;
};
const two = add(add({}, {}, H), { name: 'ICICI' }, I);
const three = add(two, { name: 'SBI debit', kind: 'd' }, D);
const none = { method: null, card: null };
const save = { kind: 'out' as const, category: 'Groceries', date: '2026-12-05', private: true, mine: true, billTo: null };

test('paying: the kinds shown follow the cards there are', () => {
  assert.deepEqual(payKinds({}, none), ['UPI', 'Card', 'Cash', 'Other']);
  assert.deepEqual(payKinds(two, none), ['UPI', 'c', 'Cash', 'Other']);
  assert.deepEqual(payKinds(three, none), ['UPI', 'c', 'd', 'Cash', 'Other']);
  assert.deepEqual(payKinds(add({}, { kind: 'd' }, D), none), ['UPI', 'd', 'Card', 'Cash', 'Other']);
  assert.deepEqual(payKinds(two, { method: 'Card', card: null }), ['UPI', 'c', 'Card', 'Cash', 'Other']); // an old one that names none stays as it is
});

test('paying: tapping a kind picks its card, tapping it again clears it', () => {
  const c = pickKind(three, 'c', none);
  assert.deepEqual(c, { method: 'Card', card: H });
  assert.equal(kindOf(three, c), 'c');
  assert.deepEqual(pickKind(three, 'c', c), none);
  assert.deepEqual(pickKind(three, 'd', c), { method: 'Card', card: D });
  assert.deepEqual(pickKind(three, 'UPI', c), { method: 'UPI', card: null });
  assert.equal(firstCard({}, 'c'), null);
});

test('paying: a card no longer used is shown only where it was chosen', () => {
  const off = setCardOff(two, H, true, '2026-12-02', '2026-12-02T06:00:00.000Z');
  assert.deepEqual(cardChoices(off, { method: 'Card', card: I }).map((c) => c.id), [I]);
  assert.deepEqual(cardChoices(off, { method: 'Card', card: H }).map((c) => c.id), [I, H]);
});

test('paying: what is kept beside a payment, and only when there are cards', () => {
  assert.equal(linkFor({}, { ...save, choice: { method: 'Card', card: null } }), undefined);
  assert.deepEqual(linkFor(two, { ...save, choice: { method: 'Card', card: I } }), { card: I, to_card: null });
  assert.deepEqual(linkFor(two, { ...save, choice: { method: 'UPI', card: I } }), { card: null, to_card: null });
  assert.deepEqual(linkFor(two, { ...save, mine: false, private: false, choice: { method: 'Card', card: I } }), { card: null, to_card: null }); // somebody else paid
  const bill = { ...save, category: BILL_CATEGORY, choice: { method: 'UPI' as const, card: null } };
  assert.deepEqual(linkFor(two, bill), { card: null, to_card: H });
  assert.deepEqual(linkFor(two, { ...bill, billTo: I }), { card: null, to_card: I });
  assert.equal(isBill(two, { ...bill, private: false }), false);
  assert.equal(isBill(two, { ...bill, kind: 'in' }), false);
  assert.match(payProblem(two, { ...bill, choice: { method: 'Card', card: H } }) ?? '', /cannot be paid from a credit card/);
  assert.equal(payProblem(three, { ...bill, choice: { method: 'Card', card: D } }), null);
  assert.equal(billDefault(two, 'Bills'), H);
});

test('paying: the card a message names', () => {
  assert.equal(named(two, 'Payment received on your ICICI Bank Credit Card XX1234')?.id, I);
  assert.equal(named(two, 'your hdfc card'), null); // Regalia is not in it
  assert.deepEqual(choiceFor(three, 'Card', 'spent on SBI Debit Card'), { method: 'Card', card: D });
  assert.deepEqual(choiceFor(three, 'Card'), { method: 'Card', card: H });
  assert.deepEqual(choiceFor(three, 'UPI', 'ICICI'), { method: 'UPI', card: null });
  assert.deepEqual(choiceFor({}, 'Card'), { method: 'Card', card: null });
});

const read = (t: string) => { const r = parseMessage(t, '2026-12-20'); assert.ok(r.ok); return r.payment; };

test('messages: a payment received on a credit card is its bill, a refund to it is money back', () => {
  assert.equal(read('Payment of Rs 12,400 received on your HDFC Bank Credit Card ending 1234 on 12-12-26.').card, 'bill');
  assert.equal(read('Dear Customer, Rs.5,000.00 payment has been credited to your ICICI Bank Credit Card XX0001.').card, 'bill');
  const back = read('Refund of Rs 799 from Myntra has been credited to your HDFC Credit Card XX1234.');
  assert.deepEqual([back.card, back.kind, back.incomeCategory, back.method], ['refund', 'in', 'Refund', 'Card']);
  for (const t of ['Rs.450.00 debited from A/c XX4321 on 24-11-26 to VPA swiggy@icici (UPI Ref 6331).', 'Rs 2,000 spent on your HDFC Credit Card XX1234 at AMAZON on 12-12-26.', 'Rs 50,000 credited to A/c XX4321 salary from ACME.']) assert.equal(read(t).card, undefined);
});

test('messages: cashback to a savings account is not money back on a card; a bill debited from the bank is the card\'s bill', () => {
  const saved = read('Cashback of Rs 75 credited to your Savings A/c XX4321 on 05-12-26 for your Credit Card spends.');
  assert.deepEqual([saved.card, saved.kind, saved.incomeCategory], [undefined, 'in', 'Cashback']);
  assert.equal(read('Cashback of Rs 75 has been credited to your Credit Card XX1234.').card, 'refund');
  for (const t of ['Rs 12,400.00 debited from A/c XX1234 on 05-12-26 towards payment of your Credit Card XX5678. Avl Bal Rs 30,000', 'INR 9,000 debited from your account XX1234 towards payment of Example Bank Credit Card ending 5678.']) {
    const p = read(t);
    assert.deepEqual([p.card, p.kind, p.amount > 0, p.method], ['bill', 'out', true, null], t); // paid from the bank, never by card
  }
});

test('messages: several at once: a card bill gets its category only when a credit card is set up', () => {
  const t = 'Payment of Rs 12,400 received on your HDFC Bank Credit Card ending 1234.';
  const row = readBatch(t, '2026-12-20', [], [], BILL_CATEGORY)[0]!;
  assert.deepEqual([row.category, row.payment!.kind, row.payment!.method], [BILL_CATEGORY, 'out', 'UPI']);
  assert.notEqual(readBatch(t, '2026-12-20', [], [])[0]!.category, BILL_CATEGORY);
});

test('one line: "debit" is told apart from a credit card', () => {
  const line = (t: string) => { const r = parseQuickLine(t, '2026-12-20', [], []); assert.ok(r.ok); return r.line; };
  assert.equal(line('450 swiggy debit').debit, true);
  assert.equal(line('450 swiggy card').debit, undefined);
});

test('notices: a card bill shows as a due item, once for each stage', () => {
  const card = cardOf(two, H)!;
  const input = { today: '2026-12-13', nowMs: 0, dueItems: [], recurring: [], budgetRows: [], goals: [], groups: [], netWorth: null, lastBackupMs: null, hasPayments: false, sync: { mode: 'idle', pending: 0, lastSync: 0, error: null }, sessions: null } as NoticeInput;
  const at = (due: string, overdue = false) => buildNotices({ ...input, cardBills: [{ card, statement: '2026-11-25', due, left: 9000, overdue }] }, new Set(['due']), new Set());
  const soon = at('2026-12-15')[0]!;
  assert.deepEqual([soon.kind, soon.tone, soon.key, soon.open], ['due', 'soon', `card:${H}:2026-11-25:soon`, { to: 'card', id: H }]);
  assert.match(soon.title, /HDFC Regalia bill is due/);
  assert.equal(at('2026-12-12', true)[0]!.tone, 'attention');
  assert.match(at('2026-12-13')[0]!.title, /due today/);
  assert.equal(buildNotices(input, new Set(['due']), new Set()).length, 0);
});

test('safe to spend: a card bill set to repeat is not held back: its purchases are counted already', () => {
  const rec = { a: { id: 'a', c: BILL_CATEGORY, a: 9000, d: 20, m: null, n: '', x: 0 as const, t: NOW, l: '' }, b: { id: 'b', c: 'Rent', a: 100, d: 20, m: null, n: '', x: 0 as const, t: NOW, l: '' } };
  assert.equal(upcomingThisMonth([], rec, '2026-12-05', () => 'Spending', (c) => c === BILL_CATEGORY), 100);
  assert.equal(upcomingThisMonth([], rec, '2026-12-05', () => 'Spending'), 9100);
});

test('messages: one about something spent is neither a bill nor a refund, whatever it promises after', () => {
  const kinds = (m: string) => { const p = read(m); return [p.kind, p.card]; };
  for (const m of [
    'Rs.450 spent on your HDFC Credit Card XX1 at SWIGGY. Rs 20 cashback will be credited in 30 days.',
    'INR 1,200 spent on your ICICI Credit Card. Not you? Call 1800 to get it reversed.',
    'Rs 899 paid to Netflix with your HDFC Credit Card. Payment received by merchant.',
    'Rs 500 paid by debit card ending 1234. Amount may be credited back if reversed.',
  ]) assert.deepEqual(kinds(m), ['out', undefined], m);
  assert.equal(read('Thank you for the payment of Rs 899 to Netflix with your Credit Card. It was received by the merchant.').card, undefined);
  assert.equal(read('Payment of Rs 12,400 received on your HDFC Credit Card. Earn cashback on your next bill.').card, 'bill');
  assert.equal(read('We have received your payment of Rs 12,400 towards your ICICI Bank Credit Card.').card, 'bill');
  assert.deepEqual(kinds('Refund of Rs 799 for your purchase at Myntra is credited to your HDFC Credit Card.'), ['in', 'refund']);
});

test('paying: an old bill keeps the card it pays; another card drops what was about the old one', () => {
  const bill = { ...save, category: BILL_CATEGORY, choice: { method: 'UPI' as const, card: null } };
  const later = { ...two, 'main:2026-12-11': { k: 'main' as const, id: 'main:2026-12-11', d: '2026-12-11', c: I, x: 0 as const, t: NOW } };
  assert.equal(linkFor(later, { ...bill, date: '2026-12-05' })!.to_card, H);
  assert.equal(linkFor(later, { ...bill, date: '2026-12-15' })!.to_card, I);
  const before = { id: 'x', how: null, card: H, to_card: null, bill: '2027-01-25', ahead: 0 as const, amount: null, day: null, updated_at: NOW, dirty: 0 as const };
  assert.equal(linkFor(two, { ...save, choice: { method: 'Card', card: I } }, before)!.bill, null);
  assert.equal('bill' in linkFor(two, { ...save, choice: { method: 'Card', card: H } }, before)!, false);
  assert.equal(linkFor(two, { ...bill, billTo: I }, { ...before, card: null, to_card: H, ahead: 1 })!.ahead, 0);
  // a bill that names no card (a repeat, an older device), paid ahead: saving it again with the card it paid all along keeps that
  const ahead = { ...before, card: null, bill: null, ahead: 1 as const };
  assert.equal('ahead' in linkFor(two, { ...bill, billTo: H }, ahead, H)!, false);
  assert.equal(linkFor(two, { ...bill, billTo: I }, ahead, H)!.ahead, 0);
  assert.equal(linkFor(two, { ...bill, category: 'Groceries' }, ahead, H)!.ahead, 0);
});

test('paying: a message about a card that is saved as its bill did not come from a card', () => {
  assert.equal(messageMethod(two, { kind: 'out', category: BILL_CATEGORY, private: true }, 'Card'), null);
  assert.equal(messageMethod(two, { kind: 'out', category: 'Groceries', private: true }, 'Card'), 'Card');
  assert.equal(messageMethod({}, { kind: 'out', category: BILL_CATEGORY, private: true }, 'Card'), 'Card');
});

test('messages: a bill paid from an account that names the spend first is the spend', () => {
  assert.equal(read('Payment of Rs 900 paid by you, received on 1 Dec by SHOP on your Credit Card').card, undefined);
});
