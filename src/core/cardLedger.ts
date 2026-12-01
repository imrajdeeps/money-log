// A credit card's ledger (version 2.4): one walk in order that nothing re-bases. It starts with what was owed when the card was set up;
// purchases go on the bill of their statement day; bill payments and money back pay the oldest bill first. It says what is owed, bill by
// bill, and how much of each bill payment is spending (what was never logged) rather than money moved. Pure.
import { dueDay, nextStatement, statementFor } from './cards.ts';
import type { Card } from './cards.ts';
import { parseTs, round2 } from './logic.ts';

export type LedgerKind = 'buy' | 'credit' | 'pay';
/** What happened on a card: a purchase, money back (a refund, cashback, paid by somebody else) or a payment of its bill. */
export interface LedgerEvent { id: string; date: string; at: string; kind: LedgerKind; amount: number; label: string; bill: string | null; ahead: boolean }
/** One line of the card's page. bill: the statement it is on (a purchase, and what was owed at the set-up). */
export interface LedgerRow extends LedgerEvent { opening?: true }
export interface Bill { statement: string; due: string; total: number; left: number; overdue: boolean }
/** A bill payment of more than was owed: the part above it. */
export interface Over { id: string; date: string; amount: number; over: number; owed: number; ahead: boolean }
export interface Ledger {
  owed: number; // what is owed now; below zero when the bank holds money for the card
  credit: number; // money on it for the next purchases
  bills: Bill[]; // closed and not paid, the oldest first
  next: Bill; // the statement that is coming
  rows: LedgerRow[]; // up to today, the newest first
  overs: Over[];
}

interface Part { s: string; opening: boolean; a: number }
interface Walk { parts: Part[]; credit: number; totals: Map<string, number>; spent: Map<string, number>; overs: Over[] }

const RANK: Record<LedgerKind, number> = { buy: 0, credit: 1, pay: 2 };
const inOrder = (a: LedgerEvent, b: LedgerEvent): number =>
  a.date.localeCompare(b.date) || RANK[a.kind] - RANK[b.kind] || parseTs(a.at) - parseTs(b.at) || a.id.localeCompare(b.id);
const oldestFirst = (a: Part, b: Part): number => a.s.localeCompare(b.s) || Number(b.opening) - Number(a.opening);

const add = (m: Map<string, number>, k: string, n: number) => m.set(k, round2((m.get(k) ?? 0) + n));

function start(c: Card): Walk {
  const next = nextStatement(c, c.op);
  const since = round2(c.o - c.b);
  const totals = new Map<string, number>();
  add(totals, c.op, c.b);
  add(totals, next, since);
  return { parts: [{ s: c.op, opening: true, a: c.b }, { s: next, opening: true, a: since }], credit: 0, totals, spent: new Map(), overs: [] };
}

// Pays the oldest parts first. Gives what was left over, and how much went to what was owed at the set-up.
function settle(w: Walk, amount: number): { left: number; opening: number } {
  let left = amount;
  let opening = 0;
  for (const p of w.parts.sort(oldestFirst)) {
    if (left <= 0) break;
    const x = Math.min(p.a, left);
    p.a = round2(p.a - x);
    left = round2(left - x);
    if (p.opening) opening = round2(opening + x);
  }
  return { left, opening };
}

const owedIn = (w: Walk): number => round2(w.parts.reduce((n, p) => n + p.a, 0));

// The statement a purchase is on: the one of its day, or the one it was moved to (always a statement day of this card).
const billFor = (c: Card, e: LedgerEvent): string => statementFor(c, e.bill !== null && e.bill > e.date ? e.bill : e.date);

function buy(w: Walk, c: Card, e: LedgerEvent): void {
  const used = Math.min(w.credit, e.amount);
  w.credit = round2(w.credit - used);
  const s = billFor(c, e);
  w.parts.push({ s, opening: false, a: round2(e.amount - used) });
  add(w.totals, s, e.amount);
}

// A bill payment: what it pays of the purchases logged here is moved money; the rest is spending, unless it was paid ahead.
function pay(w: Walk, c: Card, e: LedgerEvent): void {
  const owed = owedIn(w);
  const { left, opening } = settle(w, e.amount);
  const unlogged = c.lg ? 0 : opening;
  w.spent.set(e.id, round2(unlogged + (e.ahead ? 0 : left)));
  if (e.ahead) w.credit = round2(w.credit + left);
  if (left > 0) w.overs.push({ id: e.id, date: e.date, amount: e.amount, over: left, owed, ahead: e.ahead });
}

function step(w: Walk, c: Card, e: LedgerEvent): void {
  if (e.kind === 'buy') buy(w, c, e);
  else if (e.kind === 'pay') pay(w, c, e);
  else w.credit = round2(w.credit + settle(w, e.amount).left);
}

function walk(c: Card, events: readonly LedgerEvent[], upTo: string): Walk {
  const w = start(c);
  for (const e of [...events].sort(inOrder)) if (e.date <= upTo) step(w, c, e);
  return w;
}

function billOf(c: Card, w: Walk, s: string, today: string): Bill {
  const due = dueDay(c, s);
  const left = round2(w.parts.filter((p) => p.s === s).reduce((n, p) => n + p.a, 0));
  return { statement: s, due, total: w.totals.get(s) ?? 0, left, overdue: left > 0 && due < today };
}

function openingRows(c: Card): LedgerRow[] {
  const row = (id: string, amount: number, bill: string): LedgerRow[] =>
    (amount > 0 ? [{ id: `${c.id}:${id}`, date: c.f, at: c.at, kind: 'buy', amount, label: '', bill, ahead: false, opening: true }] : []);
  return [...row('bill', c.b, c.op), ...row('since', round2(c.o - c.b), nextStatement(c, c.op))];
}

const rowOf = (c: Card, e: LedgerEvent): LedgerRow => (e.kind === 'buy' ? { ...e, bill: billFor(c, e) } : e);

/** The ledger of a credit card on a day. The statement day itself is still open: its bill closes the day after. */
export function ledgerOf(c: Card, events: readonly LedgerEvent[], today: string): Ledger {
  const w = walk(c, events, today);
  const coming = statementFor(c, today);
  const closed = [...new Set(w.parts.map((p) => p.s))].filter((s) => s < today).sort((a, b) => a.localeCompare(b));
  const bills = closed.map((s) => billOf(c, w, s, today)).filter((b) => b.left > 0);
  const later = round2(w.parts.filter((p) => p.s > coming).reduce((n, p) => n + p.a, 0)); // moved on to a later bill
  const next = billOf(c, w, coming, today);
  const rows = [...openingRows(c), ...events.filter((e) => e.date <= today).map((e) => rowOf(c, e))].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  return { owed: round2(owedIn(w) - w.credit), credit: w.credit, bills, next: { ...next, left: round2(next.left + later) }, rows, overs: w.overs };
}

/** How much of each bill payment counts as spending, also of one for a later day (by its id). What is left of it is money moved. */
export const spentOnBills = (c: Card, events: readonly LedgerEvent[]): Map<string, number> => walk(c, events, '9999-12-31').spent;

/** Everything owed at the end of a statement day, before later payments: what that statement says. What was moved to a later bill is not on it. */
export const owedOn = (c: Card, events: readonly LedgerEvent[], day: string): number => {
  const w = walk(c, events, day);
  return round2(w.parts.filter((p) => p.s <= day).reduce((n, p) => n + p.a, 0) - w.credit);
};
