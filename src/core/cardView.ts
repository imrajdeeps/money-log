// What the cards make of the person's payments (version 2.4): how each was paid, each credit card's ledger, and how much of a bill payment
// is spending. One rule, used everywhere money is added up (docs/prd-2.4.md, Decisions). Pure.
import { afterSetUp, allCards, allFixes, billCardOf, cardOf, cardsSince, creditCards, isBillCategory, mainOn, removeBillCategory, repeatPaidWith } from './cards.ts';
import type { Card, Cards } from './cards.ts';
import { linkOf } from './cardLinks.ts';
import type { CardLink, CardLinks } from './cardLinks.ts';
import { ledgerOf, spentOnBills } from './cardLedger.ts';
import type { Ledger, LedgerEvent } from './cardLedger.ts';
import { catKey, isIncome, isMine, round2 } from './logic.ts';
import type { Entry, Method } from './logic.ts';
import { tr } from './i18n.ts';

/** How a payment was paid. card: the card it is on; method: the way of paying otherwise; asIs: exactly as before cards (nothing is known here). */
export interface PaidWith { method: Method | null; card: Card | null; waiting: boolean; asIs: boolean }

export interface CardView {
  any: boolean; // at least one card is set up
  credit: boolean; // at least one credit card
  ledgers: ReadonlyMap<string, Ledger>;
  events: ReadonlyMap<string, readonly LedgerEvent[]>;
  counted: ReadonlyMap<string, number>; // bill payments: how much of each is spending
  billTo: ReadonlyMap<string, Card>; // bill payments: the card each pays
  waiting: readonly Entry[]; // paid by the person, added by somebody else, and how is not said
  paidWith: (e: Entry) => PaidWith;
  link: (id: string) => CardLink | undefined;
}

export interface CardSources { cards: Cards; links: CardLinks; entries: readonly Entry[]; me: string | null; today: string }

const asIs = (e: Entry): PaidWith => ({ method: e.method, card: null, waiting: false, asIs: true });
const on = (card: Card): PaidWith => ({ method: 'Card', card, waiting: false, asIs: false });
const by = (method: Method | null): PaidWith => ({ method, card: null, waiting: false, asIs: false });

/** Whether a payment left the person's own money. */
export function paidByMe(e: Entry, me: string | null): boolean {
  if (e.deleted_at || e.share_of) return false;
  if (e.group_id) return e.paid_by !== null && e.paid_by === me;
  return isMine(e, me);
}

// What the person said about this very payment.
function said(s: CardSources, e: Entry, mine: boolean): PaidWith | null {
  const link = linkOf(s.links, e.id);
  if (!link) return null;
  const card = cardOf(s.cards, link.card);
  const fromRepeat = e.repeat_id !== undefined && e.method === null;
  if (mine && !fromRepeat) return e.method === 'Card' && card ? on(card) : null;
  if (link.how === 'Card') return card ? on(card) : null;
  return link.how ? by(link.how) : null;
}

function byRepeat(s: CardSources, e: Entry): PaidWith | null {
  if (e.repeat_id === undefined || e.repeat_month === undefined || e.method !== null) return null;
  const p = repeatPaidWith(s.cards, e.repeat_id, e.repeat_month);
  if (p === null) return null;
  return p === 'bank' ? by(null) : on(p);
}

// One the person added and named no card for: the card that was main on its day.
function unnamed(s: CardSources, e: Entry): PaidWith {
  // a card's bill that says only Card (an older device, a repeat): a bill is not paid from a credit card, so it left the bank
  if (e.method === 'Card' && billTarget(s, e, by(null))) return by(null);
  const main = e.method === 'Card' && !isIncome(e) ? mainOn(s.cards, e.entry_date) : null;
  return main && afterSetUp(main, e.entry_date, e.created_at) ? on(main) : asIs(e);
}

/** How a payment was paid: the first of the four rules that answers. */
export function paidWith(s: CardSources, e: Entry): PaidWith {
  if (!paidByMe(e, s.me)) return asIs(e);
  const mine = isMine(e, s.me);
  const answer = said(s, e, mine) ?? byRepeat(s, e);
  if (answer) return answer;
  if (mine) return unnamed(s, e);
  const since = cardsSince(s.cards);
  if (!since || !afterSetUp(since, e.entry_date, e.created_at)) return asIs(e);
  return { method: null, card: null, waiting: true, asIs: false };
}

/**
 * What taking a category off every card's bill would change (2.4.2), worked out as the app does: how many payments count as spending again
 * and by how much (a part above what was owed counted already), and each card's figure before and after.
 */
export function withoutBillCategory(s: CardSources, view: CardView, category: string, nowIso: string): { n: number; spending: number; owed: { card: Card; before: number; after: number }[] } {
  const after = cardView({ ...s, cards: removeBillCategory(s.cards, category, nowIso) });
  const moved = s.entries.filter((e) => view.billTo.has(e.id) && catKey(e.category) === catKey(category) && !after.billTo.has(e.id));
  const spending = round2(moved.reduce((sum, e) => sum + e.amount - (view.counted.get(e.id) ?? 0), 0));
  const owed = creditCards(s.cards).map((card) => ({ card, before: view.ledgers.get(card.id)?.owed ?? 0, after: after.ledgers.get(card.id)?.owed ?? 0 })).filter((o) => o.before !== o.after);
  return { n: moved.length, spending, owed };
}

/** The credit card a payment pays the bill of: only the person's own private payment, after that card's set-up, not from a credit card. */
export function billTarget(s: CardSources, e: Entry, p: PaidWith): Card | null {
  if (e.group_id || e.share_of || e.deleted_at || isIncome(e) || !isMine(e, s.me) || p.card?.y === 'c') return null;
  if (!isBillCategory(s.cards, e.category)) return null;
  const named = cardOf(s.cards, linkOf(s.links, e.id)?.to_card);
  const card = named?.y === 'c' ? named : billCardOf(s.cards, e.category, e.entry_date);
  return card && afterSetUp(card, e.entry_date, e.created_at) ? card : null;
}

const labelOf = (e: Entry): string => e.note.split(' · ')[0] || e.category;

const eventOf = (e: Entry, kind: LedgerEvent['kind'], link: CardLink | undefined): LedgerEvent =>
  ({ id: e.id, date: e.entry_date, at: e.created_at, kind, amount: e.amount, label: labelOf(e), bill: link?.bill ?? null, ahead: link?.ahead === 1 });

class Builder {
  readonly events = new Map<string, LedgerEvent[]>();
  readonly billTo = new Map<string, Card>();
  readonly waiting: Entry[] = [];
  readonly memo = new Map<string, PaidWith>();
  readonly s: CardSources;

  constructor(s: CardSources) {
    this.s = s;
    for (const c of creditCards(s.cards)) this.events.set(c.id, []);
  }

  private push(c: Card, e: LedgerEvent): void {
    if (afterSetUp(c, e.date, e.at)) this.events.get(c.id)?.push(e);
  }

  entry(e: Entry): void {
    const p = paidWith(this.s, e);
    this.memo.set(e.id, p);
    if (!paidByMe(e, this.s.me)) return;
    if (p.waiting) this.waiting.push(e);
    const link = linkOf(this.s.links, e.id);
    if (p.card?.y === 'c') return this.push(p.card, eventOf(e, isIncome(e) ? 'credit' : 'buy', link));
    const bill = billTarget(this.s, e, p);
    if (!bill) return;
    this.billTo.set(e.id, bill);
    this.push(bill, eventOf(e, 'pay', link));
  }

  // An expense somebody else added that is no longer on the device (the group was left): what was kept of it still counts.
  kept(link: CardLink): void {
    const card = cardOf(this.s.cards, link.card);
    if (card?.y !== 'c' || link.amount === null || link.day === null || link.how !== 'Card' || link.day < card.f) return;
    this.events.get(card.id)?.push({ id: link.id, date: link.day, at: link.updated_at, kind: 'buy', amount: link.amount, label: tr('From a group you left'), bill: link.bill, ahead: false });
  }

  fixes(): void {
    for (const f of allFixes(this.s.cards)) {
      const card = cardOf(this.s.cards, f.c);
      if (f.w === 'paid' && card) this.push(card, { id: f.id, date: f.d, at: f.t, kind: 'credit', amount: f.a, label: tr('Paid by somebody else'), bill: null, ahead: false });
    }
  }
}

const NONE: CardView = {
  any: false, credit: false, ledgers: new Map(), events: new Map(), counted: new Map(), billTo: new Map(), waiting: [], paidWith: asIs, link: () => undefined,
};

/** Everything the cards say about these payments (the person's own, and the group expenses on the device). */
export function cardView(s: CardSources): CardView {
  if (allCards(s.cards).length === 0) return NONE;
  const b = new Builder(s);
  const here = new Set<string>();
  for (const e of s.entries) { here.add(e.id); b.entry(e); }
  for (const l of Object.values(s.links)) if (!here.has(l.id)) b.kept(l);
  b.fixes();
  const ledgers = new Map<string, Ledger>();
  const counted = new Map<string, number>();
  for (const c of creditCards(s.cards)) {
    const events = b.events.get(c.id) ?? [];
    ledgers.set(c.id, ledgerOf(c, events, s.today));
    for (const [id, n] of spentOnBills(c, events)) counted.set(id, n);
  }
  return {
    any: true, credit: creditCards(s.cards).length > 0, ledgers, events: b.events, counted, billTo: b.billTo, waiting: b.waiting,
    paidWith: (e) => b.memo.get(e.id) ?? paidWith(s, e), link: (id) => linkOf(s.links, id),
  };
}

/** The payments as spending sees them: a bill payment counts only as much as was never logged, and not at all when that is nothing. */
export function withoutBills(entries: readonly Entry[], view: CardView): Entry[] {
  if (view.counted.size === 0) return entries as Entry[];
  const out: Entry[] = [];
  for (const e of entries) {
    const n = view.counted.get(e.id);
    if (n === undefined || n === e.amount) out.push(e);
    else if (n > 0) out.push({ ...e, amount: n });
  }
  return out;
}

/** What was paid to cards in a month and is not counted as spending. */
export const movedToCards = (entries: readonly Entry[], view: CardView, month: string): number =>
  round2(entries.filter((e) => !e.deleted_at && e.entry_date.startsWith(month)).reduce((n, e) => n + (view.counted.has(e.id) ? e.amount - view.counted.get(e.id)! : 0), 0));

export interface DueBill { card: Card; statement: string; due: string; left: number; overdue: boolean }

/** The bills to show: overdue, or due within these days. The oldest due first. */
export function dueBills(cards: Cards, view: CardView, until: string): DueBill[] {
  return creditCards(cards)
    .flatMap((card) => (view.ledgers.get(card.id)?.bills ?? []).map((b) => ({ card, statement: b.statement, due: b.due, left: b.left, overdue: b.overdue })))
    .filter((b) => b.due <= until)
    .sort((a, b) => a.due.localeCompare(b.due) || a.card.n.localeCompare(b.card.n));
}

/**
 * What has to be kept beside expenses somebody else added that are on a credit card: the card, amount and day, so leaving the group does
 * not change what is owed. Null when everything is kept already.
 */
export function keptCopies(s: CardSources): { id: string; patch: Partial<CardLink> }[] {
  const out: { id: string; patch: Partial<CardLink> }[] = [];
  for (const e of s.entries) {
    if (!e.group_id || isMine(e, s.me)) continue;
    const link = linkOf(s.links, e.id);
    const p = paidWith(s, e);
    const counts = paidByMe(e, s.me) && p.card?.y === 'c' && afterSetUp(p.card, e.entry_date, e.created_at);
    if (!counts) {
      if (link && link.amount !== null) out.push({ id: e.id, patch: { amount: null, day: null } });
    } else if (link?.how !== 'Card' || link.card !== p.card!.id || link.amount !== e.amount || link.day !== e.entry_date) {
      out.push({ id: e.id, patch: { how: 'Card', card: p.card!.id, amount: e.amount, day: e.entry_date } });
    }
  }
  return out;
}
