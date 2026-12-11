// The cards the person pays with (version 2.4, docs/prd-2.4.md): what is kept about them and how it is changed and merged. One block of
// its own, merged item by item (the latest change wins), holds the cards, which one is main from when, corrections, and what each repeat
// is paid with. Which card a payment is on is a row of its own (cardLinks.ts). Pure: no DOM, no storage, no network.
import { catKey, daysInMonth, isValidDate, laterThan, newId, normName, parseTs, round2 } from './logic.ts';
import { tr } from './i18n.ts';

export type CardKind = 'c' | 'd'; // credit, debit
/** A card's statement and due days, from a day on. */
export interface CardDays { f: string; s: number; u: number }
export interface Card {
  k: 'card';
  id: string;
  n: string;
  y: CardKind;
  f: string; // the day it was set up
  at: string; // ...and when: what is dated that day counts only when it was logged after
  o: number; // owed on it then
  b: number; // of that, the last bill still to pay
  op: string; // the statement day of that bill
  lg: 0 | 1; // whether the purchases in what was owed were logged here (0: paying them counts as spending)
  acc: string | null; // a credit card: its item in net worth; a debit card: the bank account it takes from
  days: CardDays[]; // by their first day; the first one counts from before it, too
  cats: string[]; // other categories its bill is logged under (the built-in one always is)
  off: string | null; // the day it stopped being used
  x: 0 | 1;
  t: string;
}
/** Which card is main (where a card payment that names none goes) from a day on. */
export interface MainStep { k: 'main'; id: string; d: string; c: string; x: 0 | 1; t: string }
export type FixKind = 'missed' | 'fee' | 'refund' | 'paid';
/** What a bill had and the app did not: an expense or a refund made from it (e), or paid by somebody else (its own amount). */
export interface CardFix { k: 'fix'; id: string; c: string; d: string; a: number; w: FixKind; e: string | null; x: 0 | 1; t: string }
/** What a shared repeat the person pays is paid with, from a month on (c null: the bank, as without a card). */
export interface RepeatPay { k: 'rp'; id: string; r: string; m: string; c: string | null; x: 0 | 1; t: string }
/** The card of a payment of the person's own that repeats. */
export interface RecurCard { k: 'pr'; id: string; r: string; c: string | null; x: 0 | 1; t: string }
export type CardItem = Card | MainStep | CardFix | RepeatPay | RecurCard;
export type Cards = Record<string, CardItem>;

export const BILL_CATEGORY = 'Credit card bill';
export const MAX_CARD_NAME = 40;
const MAX_CARDS = 20;
const MAX_ITEMS = 1200; // the block stays well under the database's limit
const MAX_DAYS = 40;
const MAX_CATS = 12;

// ---------------------------------------------------------------- reading
const items = <K extends CardItem['k']>(cards: Cards, k: K): Extract<CardItem, { k: K }>[] =>
  Object.values(cards).filter((v): v is Extract<CardItem, { k: K }> => v.k === k && !v.x);

const byAge = (a: Card, b: Card): number => a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

/** Every card kept, the ones no longer used included, the oldest first. */
export const allCards = (cards: Cards): Card[] => items(cards, 'card').sort(byAge);
/** The cards that can be picked. */
export const usableCards = (cards: Cards, kind?: CardKind): Card[] => allCards(cards).filter((c) => c.off === null && (!kind || c.y === kind));
export const creditCards = (cards: Cards): Card[] => allCards(cards).filter((c) => c.y === 'c');
export const cardOf = (cards: Cards, id: string | null | undefined): Card | null => {
  const v = id && Object.hasOwn(cards, id) ? cards[id] : undefined;
  return v?.k === 'card' && !v.x ? v : null;
};
/** The day and time the first card was set up (null: none). Before it nothing changes. */
export const cardsSince = (cards: Cards): Pick<Card, 'f' | 'at'> | null => allCards(cards).sort((a, b) => a.f.localeCompare(b.f) || byAge(a, b))[0] ?? null;

/** Whether something dated `date` and logged at `at` is after a card's set-up: later days, and that day what was logged after it. */
export const afterSetUp = (c: Pick<Card, 'f' | 'at'>, date: string, at: string): boolean =>
  date > c.f || (date === c.f && parseTs(at) > parseTs(c.at));

/** The card a card payment of that day goes on when it names none: the main one then. */
export function mainOn(cards: Cards, day: string): Card | null {
  const steps = items(cards, 'main').filter((m) => m.d <= day && cardOf(cards, m.c)?.y === 'c').sort((a, b) => b.d.localeCompare(a.d));
  return cardOf(cards, steps[0]?.c);
}

/** The main card from now on (a change made today counts from tomorrow, and is shown at once). */
export function mainCard(cards: Cards): Card | null {
  return mainOn(cards, '9999-12-31');
}

export const fixesOf = (cards: Cards, card: string): CardFix[] => items(cards, 'fix').filter((f) => f.c === card).sort((a, b) => b.d.localeCompare(a.d) || a.id.localeCompare(b.id));
export const allFixes = (cards: Cards): CardFix[] => items(cards, 'fix');

/** What a shared repeat is paid with in a month: the card, 'bank', or null when nothing was chosen. */
export function repeatPaidWith(cards: Cards, repeat: string, month: string): Card | 'bank' | null {
  const step = items(cards, 'rp').filter((p) => p.r === repeat && p.m <= month).sort((a, b) => b.m.localeCompare(a.m))[0];
  if (!step) return null;
  return cardOf(cards, step.c) ?? 'bank';
}

/** The card a payment of the person's own that repeats goes on (null: none was chosen). */
export const recurCard = (cards: Cards, recurring: string): Card | null => {
  const v = cards[recurId(recurring)];
  return v?.k === 'pr' && !v.x ? cardOf(cards, v.c) : null;
};

const recurId = (r: string): string => `pr:${r}`;
const isBuiltInBill = (category: string): boolean => catKey(category) === catKey(BILL_CATEGORY);

/** The credit card a bill logged under this category pays when it names none: the card with that category, else the main one. Null: not a bill. */
export function billCardOf(cards: Cards, category: string, day: string): Card | null {
  const key = catKey(category);
  const own = creditCards(cards).find((c) => c.cats.some((x) => catKey(x) === key));
  if (own) return own;
  return isBuiltInBill(category) ? mainOn(cards, day) : null;
}

const NAME_STOP = new Set(['card', 'credit', 'debit', 'bank', 'the', 'and']);
/**
 * Whether a category's name says it is this card's bill (2.4.2): it names the card ("HDFC bill" for "HDFC credit card"), or says credit card.
 * Only those are carried over from net worth without asking, and ticked to start with when asked; "Phone bill" or "Eating out" are not.
 */
export function namesCard(category: string, cardName: string): boolean {
  if (/\bcredit card\b/i.test(category)) return true;
  const words = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !NAME_STOP.has(w));
  const cat = new Set(words(category));
  return words(cardName).some((w) => cat.has(w));
}

/**
 * Stop logging card bills under one of the person's own categories (2.4.2), on every credit card that has it: on one alone, its payments
 * would go to the next card with it and still not be spending. The built-in one cannot be removed. Nothing is stored about the payments,
 * so every figure follows at once, from each card's set-up on.
 */
export function removeBillCategory(cards: Cards, category: string, nowIso: string): Cards {
  const out: Cards = { ...cards };
  for (const c of creditCards(cards)) {
    if (c.cats.some((x) => catKey(x) === catKey(category))) out[c.id] = { ...c, cats: c.cats.filter((x) => catKey(x) !== catKey(category)), t: laterThan(c.t, nowIso) };
  }
  return creditCards(cards).some((c) => out[c.id] !== cards[c.id]) ? out : cards;
}

/** The categories another credit card already logs its bill under: a category is one card's bill only (2.4.2). */
const heldElsewhere = (cards: Cards, id: string | null): Set<string> => new Set(creditCards(cards).filter((c) => c.id !== id).flatMap((c) => c.cats.map(catKey)));
export const freeBillCats = (cards: Cards, id: string | null, cats: readonly string[]): string[] => { const held = heldElsewhere(cards, id); return cats.filter((c) => !held.has(catKey(c))); };

/** Whether a payment of this category can be a card's bill. */
export const isBillCategory = (cards: Cards, category: string): boolean =>
  creditCards(cards).length > 0 && (isBuiltInBill(category) || creditCards(cards).some((c) => c.cats.some((x) => catKey(x) === catKey(category))));

/**
 * The net worth item a credit card is, among those no other card has: the one of its name, or the only one when it is the only card without
 * one. Null: it has none, and needs a line of its own.
 */
export function itemFor<T extends { k: string; x: 0 | 1 }>(cards: Cards, id: string, goals: Readonly<Record<string, T>>): Extract<T, { k: 'w' }> | null {
  const card = cardOf(cards, id);
  const others = creditCards(cards).filter((c) => c.id !== id);
  const taken = new Set(others.map((c) => c.acc));
  type W = Extract<T, { k: 'w' }> & { id: string; n: string; s: string; c: string };
  const free = (Object.values(goals) as W[]).filter((i) => i.k === 'w' && !i.x && i.s === 'd' && i.c === 'card' && !taken.has(i.id));
  const same = free.find((i) => catKey(i.n) === catKey(card?.n ?? ''));
  return same ?? (free.length === 1 && others.every((c) => c.acc !== null) ? free[0]! : null);
}

// ---------------------------------------------------------------- statement and due days
/** A day of a month, or its last day when the month is shorter. */
export const dayOf = (month: string, day: number): string => `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;

const monthAfter = (month: string, n: number): string => {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const t = y * 12 + m - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
export const daysAfter = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dayAfter = (iso: string): string => daysAfter(iso, 1);

const daysOn = (c: Pick<Card, 'days'>, day: string): CardDays => c.days.filter((d) => d.f <= day).at(-1) ?? c.days[0]!;

// The first `day` of the month on or after a date.
const firstOn = (date: string, day: number): string => {
  const here = dayOf(date.slice(0, 7), day);
  return here >= date ? here : dayOf(monthAfter(date.slice(0, 7), 1), day);
};

/** The statement after one: by the days that count from the day after it. */
export const nextStatement = (c: Pick<Card, 'days'>, statement: string): string => {
  const from = dayAfter(statement);
  return firstOn(from, daysOn(c, from).s);
};

/** The statement a purchase of that day is on: the first one on or after it. */
export function statementFor(c: Pick<Card, 'days' | 'op'>, date: string): string {
  let s = c.op;
  while (s < date) s = nextStatement(c, s);
  return s;
}

/** The day a statement's bill is due: the first due day after it. */
export const dueDay = (c: Pick<Card, 'days'>, statement: string): string => firstOn(dayAfter(statement), daysOn(c, statement).u);

/** The last statement day before `day` for days just typed, and that day itself when it is one. */
export function lastStatement(statementDay: number, day: string): { before: string; today: boolean } {
  const here = dayOf(day.slice(0, 7), statementDay);
  if (here < day) return { before: here, today: false };
  return { before: dayOf(monthAfter(day.slice(0, 7), -1), statementDay), today: here === day };
}

// ---------------------------------------------------------------- changes (each returns a new map)
export type CardsResult = { ok: true; cards: Cards; id: string } | { ok: false; error: string };

export interface CardInput {
  name: string;
  kind: CardKind;
  statementDay: number;
  dueDay: number;
  owed: number;
  bill: number;
  billToday: boolean; // set up on a statement day: the bill still to pay is that day's, not the one before
  logged: boolean; // the purchases in what is owed were logged here
  account: string | null;
  cats: string[];
  main: boolean;
}

const badDay = (n: number): boolean => !Number.isInteger(n) || n < 1 || n > 31;
const badMoney = (n: number): boolean => !Number.isFinite(n) || n < 0 || n >= 1e9 || round2(n) !== n;

function checkCard(cards: Cards, i: Pick<CardInput, 'name' | 'kind' | 'statementDay' | 'dueDay' | 'owed' | 'bill'>, id?: string): string | null {
  const n = normName(i.name);
  if (n === '') return tr('Give the card a name.');
  if (n.length > MAX_CARD_NAME) return tr('Use at most {0} characters.', MAX_CARD_NAME);
  if (allCards(cards).some((c) => c.id !== id && catKey(c.n) === catKey(n))) return tr('Another card has that name.');
  if (i.kind === 'd') return null;
  if (badDay(i.statementDay) || badDay(i.dueDay)) return tr('The day must be between 1 and 31.');
  if (badMoney(i.owed) || badMoney(i.bill)) return tr('Enter an amount, with at most two decimals.');
  return i.bill > i.owed ? tr('The last bill cannot be more than what you owe.') : null;
}

const mainId = (day: string): string => `main:${day}`;

// The first main card counts from its set-up; a change counts from tomorrow, so what was logged today stays where it is.
function setMain(cards: Cards, card: Card, todayIso: string, nowIso: string): Cards {
  const cur = mainCard(cards);
  if (cur?.id === card.id) return cards;
  const d = cur ? dayAfter(todayIso) : card.f;
  const id = mainId(d);
  const prev = cards[id];
  return { ...cards, [id]: { k: 'main', id, d, c: card.id, x: 0, t: prev ? laterThan(prev.t, nowIso) : nowIso } };
}

/** Make a credit card the main one. */
export function makeMain(cards: Cards, id: string, todayIso: string, nowIso: string): Cards {
  const c = cardOf(cards, id);
  return c?.y === 'c' && c.off === null ? setMain(cards, c, todayIso, nowIso) : cards;
}

const cleanCats = (cats: readonly string[]): string[] => [...new Set(cats.map(normName).filter((c) => c !== '' && !isBuiltInBill(c)))].slice(0, MAX_CATS);

export function addCard(cards: Cards, i: CardInput, todayIso: string, nowIso: string, id: string = newId()): CardsResult {
  const bad = checkCard(cards, i);
  if (bad) return { ok: false, error: bad };
  if (allCards(cards).length >= MAX_CARDS || Object.keys(cards).length >= MAX_ITEMS) return { ok: false, error: tr('That is the most cards one account can keep.') };
  const credit = i.kind === 'c';
  const last = lastStatement(credit ? i.statementDay : 1, todayIso);
  const card: Card = {
    k: 'card', id, n: normName(i.name), y: i.kind, f: todayIso, at: nowIso,
    o: credit ? i.owed : 0, b: credit ? i.bill : 0, op: last.today && i.billToday ? todayIso : last.before, lg: i.logged ? 1 : 0,
    acc: i.account, days: credit ? [{ f: todayIso, s: i.statementDay, u: i.dueDay }] : [], cats: credit ? cleanCats(freeBillCats(cards, id, i.cats)) : [], off: null, x: 0, t: nowIso,
  };
  const out: Cards = { ...cards, [id]: card };
  return { ok: true, id, cards: credit && (i.main || !mainCard(cards)) ? setMain(out, card, todayIso, nowIso) : out };
}

export interface CardEdit { name: string; statementDay: number; dueDay: number; account: string | null; cats?: readonly string[]; replaceCats?: boolean } // cats: the categories the linked item's bill was logged under; replaceCats: the person chose them, so they replace the card's (2.4.2)

// New days count from the statement after the next one that is coming; until the first statement after the set-up they simply replace
// the old ones (a day typed wrong is put right).
function withDays(c: Card, s: number, u: number, todayIso: string): Pick<Card, 'days' | 'op'> {
  const last = c.days.at(-1);
  if (!last || (last.s === s && last.u === u)) return { days: c.days, op: c.op };
  const first = nextStatement(c, c.op);
  if (c.days.length === 1 && todayIso <= first) {
    const at = lastStatement(s, c.f);
    return { days: [{ ...last, s, u }], op: at.today && c.op === c.f ? c.f : at.before };
  }
  const f = dayAfter(statementFor(c, todayIso));
  return { days: [...c.days.filter((d) => d.f < f), { f, s, u }].slice(-MAX_DAYS), op: c.op };
}

// The bill categories an edit asks for: the ones chosen in place of the card's, or added to them.
const editedCats = (had: readonly string[], asked: readonly string[], replace: boolean | undefined): readonly string[] => (replace ? asked : [...had, ...asked]);

export function editCard(cards: Cards, id: string, i: CardEdit, todayIso: string, nowIso: string): CardsResult {
  const cur = cardOf(cards, id);
  if (!cur) return { ok: false, error: tr('That card is gone.') };
  const bad = checkCard(cards, { name: i.name, kind: cur.y, statementDay: i.statementDay, dueDay: i.dueDay, owed: cur.o, bill: cur.b }, id);
  if (bad) return { ok: false, error: bad };
  const days = cur.y === 'c' ? withDays(cur, i.statementDay, i.dueDay, todayIso) : {};
  const cats = cur.y === 'c' && i.cats ? cleanCats(freeBillCats(cards, id, editedCats(cur.cats, i.cats, i.replaceCats))) : cur.cats;
  return { ok: true, id, cards: { ...cards, [id]: { ...cur, ...days, n: normName(i.name), acc: i.account, cats, t: laterThan(cur.t, nowIso) } } };
}

/** Stop using a card (its bill can still be paid), or use it again. The main one hands over to the oldest other credit card. */
export function setCardOff(cards: Cards, id: string, off: boolean, todayIso: string, nowIso: string): Cards {
  const cur = cardOf(cards, id);
  if (!cur || (cur.off !== null) === off) return cards;
  const out: Cards = { ...cards, [id]: { ...cur, off: off ? todayIso : null, t: laterThan(cur.t, nowIso) } };
  const next = usableCards(out, 'c')[0];
  return off && next && mainCard(cards)?.id === id ? setMain(out, next, todayIso, nowIso) : out;
}

/** Take a card away altogether (one nothing was paid with: set up by mistake). Where it was main, the oldest other credit card is. */
export function removeCard(cards: Cards, id: string, nowIso: string): Cards {
  const cur = cardOf(cards, id);
  if (!cur) return cards;
  const out: Cards = { ...cards, [id]: { ...cur, x: 1, t: laterThan(cur.t, nowIso) } };
  const next = usableCards(out, 'c')[0];
  for (const m of next ? items(out, 'main').filter((s) => s.c === id) : []) out[m.id] = { ...m, c: next!.id, t: laterThan(m.t, nowIso) };
  return out;
}

/** The opening bill was different: what was owed at the set-up moves by the same amount. */
export function setOpening(cards: Cards, id: string, bill: number, nowIso: string): Cards {
  const cur = cardOf(cards, id);
  if (cur?.y !== 'c' || badMoney(bill)) return cards;
  return { ...cards, [id]: { ...cur, b: bill, o: round2(cur.o - cur.b + bill), t: laterThan(cur.t, nowIso) } };
}

export interface FixInput { card: string; day: string; amount: number; what: FixKind; entry: string | null }

export function addFix(cards: Cards, i: FixInput, nowIso: string, id: string = newId()): CardsResult {
  if (!cardOf(cards, i.card)) return { ok: false, error: tr('That card is gone.') };
  if (Object.keys(cards).length >= MAX_ITEMS) return { ok: false, error: tr('That is the most corrections one account can keep.') };
  return { ok: true, id, cards: { ...cards, [id]: { k: 'fix', id, c: i.card, d: i.day, a: i.amount, w: i.what, e: i.entry, x: 0, t: nowIso } } };
}

export function removeFix(cards: Cards, id: string, nowIso: string): Cards {
  const cur = cards[id];
  return cur?.k === 'fix' && !cur.x ? { ...cards, [id]: { ...cur, x: 1, t: laterThan(cur.t, nowIso) } } : cards;
}

/** What a shared repeat is paid with, from a month on. */
export function setRepeatPay(cards: Cards, repeat: string, month: string, card: string | null, nowIso: string): Cards {
  const id = `rp:${repeat}:${month}`;
  const prev = cards[id];
  if (!prev && Object.keys(cards).length >= MAX_ITEMS) return cards;
  return { ...cards, [id]: { k: 'rp', id, r: repeat, m: month, c: card, x: 0, t: prev ? laterThan(prev.t, nowIso) : nowIso } };
}

/** The card of a payment of the person's own that repeats (null: none). */
export function setRecurCard(cards: Cards, recurring: string, card: string | null, nowIso: string): Cards {
  const id = recurId(recurring);
  const prev = cards[id];
  if (!prev && (card === null || Object.keys(cards).length >= MAX_ITEMS)) return cards;
  return { ...cards, [id]: { k: 'pr', id, r: recurring, c: card, x: 0, t: prev ? laterThan(prev.t, nowIso) : nowIso } };
}

// ---------------------------------------------------------------- sync and backup
export function mergeCards(local: Cards, remote: Cards): Cards {
  const out: Cards = { ...remote };
  for (const [k, v] of Object.entries(local)) {
    const r = Object.hasOwn(out, k) ? out[k] : undefined;
    if (!r || parseTs(v.t) >= parseTs(r.t)) out[k] = v;
  }
  return out;
}

/** Whether two copies are the same: an item has the same time only when nothing in it changed. */
export function sameCards(a: Cards, b: Cards): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && JSON.stringify(sorted(a[k]!)) === JSON.stringify(sorted(b[k]!)));
}
const sorted = (v: CardItem): [string, unknown][] => Object.entries(v).sort(([p], [q]) => p.localeCompare(q));

/* eslint-disable @typescript-eslint/no-explicit-any */
const ID_RE = /^[0-9a-z:-]{1,120}$/i;
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length >= 1 && v.length <= max;
const idOrNull = (v: unknown): boolean => v === null || (typeof v === 'string' && ID_RE.test(v));
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = (v: unknown): v is number => typeof v === 'number' && !badMoney(v);
const isDays = (v: any): v is CardDays[] => Array.isArray(v) && v.length <= MAX_DAYS && v.every((d) => d && isValidDate(d.f) && !badDay(d.s) && !badDay(d.u));
const isCats = (v: any): v is string[] => Array.isArray(v) && v.length <= MAX_CATS && v.every((c) => isText(c, 80));

function cleanOneCard(v: any): Card | null {
  const days: CardDays[] | null = isDays(v.days) ? v.days : null;
  const texts = isText(v.n, MAX_CARD_NAME) && isValidDate(v.f) && Number.isFinite(parseTs(v.at)) && isValidDate(v.op);
  if (!days || !texts || !isCats(v.cats) || !idOrNull(v.acc)) return null;
  if (!money(v.o) || !money(v.b) || (v.y !== 'c' && v.y !== 'd') || (v.y === 'c' && days.length === 0)) return null;
  const off = isValidDate(v.off) ? v.off : null;
  return { k: 'card', id: v.id, n: v.n, y: v.y, f: v.f, at: v.at, o: v.o, b: v.b, op: v.op, lg: v.lg === 1 ? 1 : 0, acc: v.acc, days: days.map((d) => ({ f: d.f, s: d.s, u: d.u })).sort((a, b) => a.f.localeCompare(b.f)), cats: [...v.cats], off, x: v.x, t: v.t };
}
const cleanMain = (v: any): MainStep | null => (isValidDate(v.d) && isText(v.c, 120) && v.id === mainId(v.d) ? { k: 'main', id: v.id, d: v.d, c: v.c, x: v.x, t: v.t } : null);
const FIXES: readonly unknown[] = ['missed', 'fee', 'refund', 'paid'];
const cleanFix = (v: any): CardFix | null => (isText(v.c, 120) && isValidDate(v.d) && money(v.a) && FIXES.includes(v.w) && idOrNull(v.e) ? { k: 'fix', id: v.id, c: v.c, d: v.d, a: v.a, w: v.w, e: v.e, x: v.x, t: v.t } : null);
const cleanRepeatPay = (v: any): RepeatPay | null => (isText(v.r, 60) && typeof v.m === 'string' && MONTH.test(v.m) && idOrNull(v.c) && v.id === `rp:${v.r}:${v.m}` ? { k: 'rp', id: v.id, r: v.r, m: v.m, c: v.c, x: v.x, t: v.t } : null);
const cleanRecur = (v: any): RecurCard | null => (isText(v.r, 60) && idOrNull(v.c) && v.id === recurId(v.r) ? { k: 'pr', id: v.id, r: v.r, c: v.c, x: v.x, t: v.t } : null);
const CLEAN: Record<string, (v: any) => CardItem | null> = { card: cleanOneCard, main: cleanMain, fix: cleanFix, rp: cleanRepeatPay, pr: cleanRecur };

/** Validate what comes from the server or a backup. Anything malformed is dropped, never repaired. */
export function cleanCards(p: unknown): Cards {
  const out: Cards = {};
  if (!p || typeof p !== 'object') return out;
  for (const [k, v] of Object.entries(p as Record<string, any>)) {
    if (!v || v.id !== k || !ID_RE.test(k) || (v.x !== 0 && v.x !== 1) || !Number.isFinite(parseTs(v.t))) continue;
    const item = Object.hasOwn(CLEAN, v.k) ? CLEAN[v.k]!(v) : null;
    if (item) out[k] = item;
    if (Object.keys(out).length >= MAX_ITEMS) break;
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
