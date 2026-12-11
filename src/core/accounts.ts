// Net worth worked out from the person's accounts (version 2.3, docs/prd-2.3.md). An account is a net worth item with settings (kept in
// the item's `w`, which 2.2.1 carries unchanged): which ways of paying take money from it, whether money received lands in it, which
// categories move money into it (or pay it off, for a card), a yearly interest rate (FD, RD, PPF) and whether its value is a market
// value (mutual funds, stocks). Its balance is worked out, never stored: the figure confirmed on its day, plus the payments logged since,
// plus interest. A check-in confirms new figures. Items without settings (loans, everything else) keep their typed value or estimate.
// Pure: no DOM, no storage, no network.
import type { Goals, UdhaarItem, WorthItem } from './goals.ts';
import { netUpdates } from './goals.ts';
import type { Settlement } from './groups.ts';
import { checkInWorth, checkWorth, editWorthItem, valueNow } from './worth.ts';
import type { WorthInput, WorthResult } from './worth.ts';
import { METHODS, catKey, daysInMonth, fmtINR, isValidDate, isoDate, laterThan, normName, parseTs, round2, shiftMonth } from './logic.ts';
import type { Entry, Method } from './logic.ts';
import { afterSetUp, allCards } from './cards.ts';
import type { Card, Cards } from './cards.ts';
import type { CardView } from './cardView.ts';
import { tr } from './i18n.ts';
import { byCodeUnit } from './textOrder.ts';

export interface AccountSettings {
  pay: Method[]; // the ways of paying that take money from it (a credit card: 'Card'); each way pays from one account only
  inc: boolean; // money logged as received lands here (one account)
  cat: string[]; // categories whose payments move money into it (saving into FD or mutual funds) or pay it off (a card bill)
  ir: number; // yearly interest rate, deposits only (0: none)
  mk: boolean; // a market value (mutual funds, stocks): asked at the check-in
  at: string | null; // when its figure was confirmed: a payment logged later that same day still counts
  ck: string | null; // the day its figure was last really given (a check-in, the set-up); null: the day it is confirmed on
  sc: string | null; // 2.4.1: the day what moves the accounts last changed (any of them); a start date cannot go back before it
  fx: Fix[]; // 2.4.1: changes made by hand to what it counts from (a start date), for Why it moved; the latest few
}

/** A change made by hand: on day d the account's figure today moved by a (a start date put earlier or later). */
export interface Fix { d: string; a: number }
const MAX_FIXES = 6;

export const NO_SETTINGS: AccountSettings = { pay: [], inc: false, cat: [], ir: 0, mk: false, at: null, ck: null, sc: null, fx: [] };
const MAX_CATS = 12;

const all = (items: Goals): WorthItem[] => Object.values(items).filter((v): v is WorthItem => v.k === 'w' && !v.x);

const textOr = (v: unknown, ok: (s: string) => boolean): string | null => (typeof v === 'string' && ok(v) ? v : null);

/** The settings of an item that is worked out from payments, or null for one kept by hand (anything malformed counts as none). */
export function settingsOf(it: WorthItem): AccountSettings | null {
  const w = it.w;
  if (!w || w.on !== 1) return null;
  const pay = Array.isArray(w.pay) ? [...new Set(w.pay.filter((m): m is Method => (METHODS as readonly unknown[]).includes(m)))] : [];
  const cat = Array.isArray(w.cat) ? [...new Set(w.cat.filter((c): c is string => typeof c === 'string' && normName(c) !== '' && c.length <= 80).map(normName))].slice(0, MAX_CATS) : [];
  const ir = typeof w.ir === 'number' && Number.isFinite(w.ir) && w.ir > 0 && w.ir <= 30 && it.s === 'a' ? round2(w.ir) : 0;
  const at = textOr(w.at, (s) => Number.isFinite(parseTs(s)));
  const ck = textOr(w.ck, isValidDate);
  return { pay, inc: w.inc === 1 && it.s === 'a', cat, ir, mk: w.mk === 1 && it.s === 'a', at, ck, sc: textOr(w.sc, isValidDate), fx: fixesOf(w.fx) };
}

const isFix = (f: unknown): f is Fix => {
  const x = f as Fix | null;
  return typeof x === 'object' && x !== null && isValidDate(x.d) && typeof x.a === 'number' && Number.isFinite(x.a) && Math.abs(x.a) < 1e12 && round2(x.a) === x.a;
};
const fixesOf = (v: unknown): Fix[] => (Array.isArray(v) ? v.filter(isFix).map((f) => ({ d: f.d, a: f.a })).slice(-MAX_FIXES) : []);

/** What is stored in the item's `w` for these settings (null: kept by hand again). */
export function settingsField(s: AccountSettings | null): Record<string, unknown> | undefined {
  if (!s) return undefined;
  return { on: 1, pay: s.pay, ...(s.inc ? { inc: 1 } : {}), cat: s.cat.slice(0, MAX_CATS), ...(s.ir > 0 ? { ir: s.ir } : {}), ...(s.mk ? { mk: 1 } : {}), ...(s.at ? { at: s.at } : {}), ...(s.ck ? { ck: s.ck } : {}), ...(s.sc ? { sc: s.sc } : {}), ...(s.fx.length > 0 ? { fx: s.fx.slice(-MAX_FIXES) } : {}) };
}

/** Whether net worth is worked out from accounts: at least one item has settings. */
export const isWorkedOut = (items: Goals): boolean => all(items).some((i) => settingsOf(i) !== null);

/** Set or clear an item's settings as they are. A way of paying, or money received, moves to this account from any other that had it. */
export function setSettings(items: Goals, id: string, s: AccountSettings | null, nowIso: string): Goals {
  const cur = items[id];
  if (cur?.k !== 'w' || cur.x) return items;
  const out: Goals = { ...items };
  if (s) {
    for (const other of all(items)) {
      const os = other.id === id ? null : settingsOf(other);
      if (!os) continue;
      const pay = os.pay.filter((m) => !s.pay.includes(m));
      const inc = os.inc && !s.inc;
      if (pay.length !== os.pay.length || inc !== os.inc) out[other.id] = { ...other, w: settingsField({ ...os, pay, inc }), t: laterThan(other.t, nowIso) };
    }
  }
  const rest: WorthItem = { ...cur };
  delete rest.w;
  const w = settingsField(s);
  out[id] = { ...rest, ...(w ? { w } : {}), t: laterThan(cur.t, nowIso) };
  return out;
}

// ---------------------------------------------------------------- what moves an account
export type FlowKind = 'in' | 'spent' | 'moved-in' | 'moved-out' | 'settled';
/** One payment's effect on one account: amount is the change of the account's own figure (a card: what you owe). */
export interface Flow { entry: string; date: string; label: string; kind: FlowKind; amount: number; with: string | null } // with: the other account of a move
export interface Worked { id: string; value: number; base: number; since: string; at: string | null; inflow: number; outflow: number; interest: number; flows: Flow[]; card?: string } // card: its figure is this card's ledger

/** 2.4: the cards and what they make of the payments. Without it everything goes where it did before cards. */
export interface CardsIn { cards: Cards; view: CardView }

/** The net worth items that are a credit card set up in Settings, by their id. */
export function cardItems(c: CardsIn | undefined): Map<string, Card> {
  const out = new Map<string, Card>();
  for (const card of c ? allCards(c.cards) : []) if (card.y === 'c' && card.acc !== null && !out.has(card.acc)) out.set(card.acc, card);
  return out;
}

/**
 * Money that moved between the person and friends without being spending: a settle-up in a group (paid back, or got back) and Udhaar
 * (lent, borrowed, and settled). amount above zero came into their own money. It moves an account; the group and Udhaar lines move the
 * other way, so net worth stays the same.
 */
export interface CashMove { id: string; date: string; at: string | null; label: string; amount: number }

export function cashMoves(settlements: readonly Settlement[], items: Goals, me: string | null): CashMove[] {
  const out: CashMove[] = [];
  for (const s of settlements) {
    if (s.deleted_at || !me) continue;
    if (s.to_user === me) out.push({ id: s.id, date: s.settle_date, at: s.created_at, label: tr('Paid back to you'), amount: s.amount });
    else if (s.from_user === me) out.push({ id: s.id, date: s.settle_date, at: s.created_at, label: tr('You paid back'), amount: -s.amount });
  }
  for (const u of Object.values(items)) {
    if (u.k !== 'u' || u.x) continue;
    const sign = (u as UdhaarItem).w === 'gave' ? -1 : 1;
    out.push({ id: u.id, date: u.d, at: null, label: tr('Udhaar: {0}', u.n), amount: sign * u.a });
    if (u.s) out.push({ id: `${u.id}:settled`, date: isoDate(new Date(parseTs(u.t))), at: u.t, label: tr('Udhaar settled: {0}', u.n), amount: -sign * u.a });
  }
  return out;
}

/** The payments that can move the person's accounts or count in their month: their own, and group expenses they paid or share in. */
export function accountEntries(own: readonly Entry[], groupEntries: readonly Entry[], me: string | null): Entry[] {
  const seen = new Set(own.map((e) => e.id));
  return [...own, ...groupEntries.filter((e) => !seen.has(e.id) && me !== null && (e.paid_by === me || Boolean(e.shares && Object.hasOwn(e.shares, me))))];
}

/** Whether a payment left the person's own money: their own private payment, or a group expense they paid (a share someone else paid is in the group line). */
const paidByMe = (e: Entry, me: string | null): boolean => {
  if (e.deleted_at || e.share_of) return false;
  if (e.group_id) return e.paid_by !== null && e.paid_by === me;
  return e.owner_id === null || e.owner_id === me;
};

interface Routes { byMethod: Map<Method, string>; fallback: string | null; income: string | null; byCat: Map<string, string>; cards: CardsIn | undefined; linked: Map<string, Card>; there: Set<string> } // there: the items still in net worth

/** Which account each way of paying, money received and each category goes to. */
function routes(items: Goals, cards?: CardsIn): Routes {
  const r: Routes = { byMethod: new Map(), fallback: null, income: null, byCat: new Map(), cards, linked: cardItems(cards), there: new Set() };
  const owned = new Set<string>();
  for (const it of all(items).sort((a, b) => a.id.localeCompare(b.id))) {
    r.there.add(it.id);
    const s = settingsOf(it);
    if (!s) continue;
    addRoutes(r, it.id, s);
    if (it.s === 'a') owned.add(it.id);
  }
  r.fallback = fallbackOf(r, owned);
  return r;
}

// The first account to claim a way of paying, a category or money received keeps it (accounts in id order, so every device agrees).
function addRoutes(r: Routes, id: string, s: AccountSettings): void {
  for (const m of s.pay) if (!r.byMethod.has(m)) r.byMethod.set(m, id);
  for (const c of s.cat) if (!r.byCat.has(catKey(c))) r.byCat.set(catKey(c), id);
  if (s.inc && r.income === null) r.income = id;
}

// A payment with no way of paying (and a settle-up or Udhaar) comes from money you own: the UPI account, else one you pay from, else the salary one.
function fallbackOf(r: Routes, owned: ReadonlySet<string>): string | null {
  const upi = r.byMethod.get('UPI');
  if (upi && owned.has(upi)) return upi;
  return [...r.byMethod.values()].find((id) => owned.has(id)) ?? r.income;
}

/** The account a payment comes from: its way of paying's, or with none (or Other, not set) the fallback. A way of paying not tracked: none. */
function sourceOf(e: Entry, r: Routes): string | null {
  const p = r.cards?.view.paidWith(e);
  if (p?.card) return p.card.y === 'd' ? debitFrom(p.card, r) : p.card.acc;
  return byMethod(p && !p.asIs ? { ...e, method: p.method } : e, r);
}

// A debit card takes from its bank account; with none named, or one removed from net worth since, from the usual account.
const debitFrom = (card: Card, r: Routes): string | null => (card.acc !== null && r.there.has(card.acc) ? card.acc : r.fallback);

function byMethod(e: Entry, r: Routes): string | null {
  const mapped = e.method ? r.byMethod.get(e.method) : undefined;
  if (mapped) return mapped;
  return e.method === null || e.method === 'Other' ? r.fallback : null;
}

const monthsBetween = (from: string, to: string): number => {
  const [y1 = 0, m1 = 1, d1 = 1] = from.split('-').map(Number);
  const [y2 = 0, m2 = 1, d2 = 1] = to.split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
};

/** Interest on a deposit, estimated: compounded monthly on the confirmed figure, for each whole month since its day. */
export function interestOn(base: number, ratePct: number, from: string, to: string): number {
  if (ratePct <= 0 || base <= 0) return 0;
  const months = Math.min(monthsBetween(from, to), 600);
  return round2(base * ((1 + ratePct / 1200) ** months - 1));
}

type Push = (id: string, f: Omit<Flow, 'amount'>, raise: number, at: string | null) => void;

// Where a spending payment's money goes: the card whose bill it pays, or the account its category moves money into. moved: how much of it
// is money moved (a card bill of more than was owed is partly spending). The bill of a card with no line in net worth (never given one,
// or removed since) moves nothing there: it is spending, as a payment whose category goes to a removed account is.
function targetOf(e: Entry, r: Routes): { to: string | null; moved: number } {
  const bill = r.cards?.view.billTo.get(e.id);
  if (bill?.acc && r.there.has(bill.acc)) return { to: bill.acc, moved: round2(e.amount - (r.cards?.view.counted.get(e.id) ?? 0)) };
  if (bill) return { to: null, moved: 0 };
  const to = r.byCat.get(catKey(e.category)) ?? null;
  const card = to ? r.linked.get(to) : undefined; // a card's item is moved by its bill alone, from its set-up on
  return card && afterSetUp(card, e.entry_date, e.created_at) ? { to: null, moved: 0 } : { to, moved: to ? e.amount : 0 };
}

// Money received that went back on a credit card lowers what is owed on it; the rest lands in the account that receives.
const landsOnCard = (e: Entry, r: Routes): Card | null => {
  const card = r.cards?.view.paidWith(e).card;
  return card?.y === 'c' ? card : null;
};

// One payment, sent to the accounts it moves: received money in, spending out, and a move between two accounts when its category goes to one.
function routeEntry(e: Entry, r: Routes, push: Push): void {
  const label = e.note ? e.note.split(' · ')[0]! : e.category;
  if (e.kind === 'in') {
    const into = landsOnCard(e, r) ? null : r.income; // a card's own figure comes from its ledger
    if (into) push(into, { entry: e.id, date: e.entry_date, label, kind: 'in', with: null }, e.amount, e.created_at);
    return;
  }
  const from = sourceOf(e, r);
  const { to, moved } = targetOf(e, r);
  if (from && to && from === to) return;
  if (from) push(from, { entry: e.id, date: e.entry_date, label, kind: to && moved > 0 ? 'moved-out' : 'spent', with: to }, -e.amount, e.created_at);
  if (to) push(to, { entry: e.id, date: e.entry_date, label, kind: 'moved-in', with: from }, moved, e.created_at);
}

// A card set up in Settings: its figure and what moved it come from its ledger.
function cardWorked(id: string, card: Card, view: CardView): Worked {
  const l = view.ledgers.get(card.id);
  const w: Worked = { id, value: l?.owed ?? card.o, base: card.o, since: card.f, at: card.at, inflow: 0, outflow: 0, interest: 0, flows: [], card: card.id };
  for (const row of l?.rows ?? []) {
    if (row.opening) continue;
    const over = row.kind !== 'buy' && view.counted.get(row.id) !== undefined ? overPaid(l!.overs, row.id) : 0;
    const amount = row.kind === 'buy' ? row.amount : -row.amount + over;
    w.flows.push({ entry: row.id, date: row.date, label: row.label, kind: row.kind === 'buy' ? 'spent' : 'moved-in', amount, with: null });
    if (amount >= 0) w.inflow = round2(w.inflow + amount); else w.outflow = round2(w.outflow - amount);
  }
  return w;
}

// The part of a bill payment above what was owed does not lower the card, unless it was paid ahead.
const overPaid = (overs: readonly { id: string; over: number; ahead: boolean }[], id: string): number => {
  const o = overs.find((x) => x.id === id);
  return o && !o.ahead ? o.over : 0;
};

/** Whether something dated `date` (made at `at`) moves an account confirmed on `since` (at `confirmed`): after that day, or later that same day. */
const counts = (date: string, at: string | null, since: string, confirmed: string | null, todayIso: string): boolean => {
  if (date > todayIso) return false;
  if (date > since) return true;
  return date === since && confirmed !== null && at !== null && parseTs(at) > parseTs(confirmed);
};

function cardsWorked(items: Goals, r: Routes): Record<string, Worked> {
  const there = new Set(all(items).map((i) => i.id));
  const view = r.cards?.view;
  if (!view) return {};
  return Object.fromEntries([...r.linked].filter(([id]) => there.has(id)).map(([id, card]) => [id, cardWorked(id, card, view)]));
}

/**
 * Every account's balance today: the figure confirmed on its day, plus what moved it after (payments, settle-ups, Udhaar), plus interest.
 * For an asset a payment out lowers it; for a card it raises what you owe, and a move into it pays it off.
 */
export function workAccounts(items: Goals, entries: readonly Entry[], me: string | null, todayIso: string, cash: readonly CashMove[] = [], cards?: CardsIn): Record<string, Worked> {
  const r = routes(items, cards);
  const out: Record<string, Worked> = {};
  const accounts = all(items).filter((i) => settingsOf(i) !== null && !r.linked.has(i.id));
  for (const it of accounts) out[it.id] = { id: it.id, value: it.a, base: it.a, since: it.d, at: settingsOf(it)!.at, inflow: 0, outflow: 0, interest: 0, flows: [] };
  const sideOf = new Map(accounts.map((i) => [i.id, i.s]));
  const push: Push = (id, f, raise, at) => {
    const w = out[id];
    if (!w || !counts(f.date, at, w.since, w.at, todayIso)) return;
    const amount = sideOf.get(id) === 'd' ? -raise : raise; // a card: spending raises what you owe, a payment into it lowers it
    w.flows.push({ ...f, amount });
    if (amount >= 0) w.inflow = round2(w.inflow + amount); else w.outflow = round2(w.outflow - amount);
  };
  for (const e of entries) if (paidByMe(e, me)) routeEntry(e, r, push);
  if (r.fallback) for (const c of cash) push(r.fallback, { entry: c.id, date: c.date, label: c.label, kind: 'settled', with: null }, c.amount, c.at);
  for (const it of accounts) {
    const w = out[it.id]!;
    const s = settingsOf(it)!;
    w.interest = s.ir > 0 && !s.mk ? interestOn(it.a, s.ir, it.d, todayIso) : 0;
    w.value = round2(it.a + w.inflow - w.outflow + w.interest);
    w.flows.sort((a, b) => byCodeUnit(b.date, a.date) || a.label.localeCompare(b.label));
  }
  return { ...out, ...cardsWorked(items, r) };
}

/** An item's figure today: worked out for an account, typed (or a loan's estimate) for the rest. */
export const figureOf = (it: WorthItem, worked: Readonly<Record<string, Worked>>, todayIso: string): number => worked[it.id]?.value ?? valueNow(it, todayIso);

const withAt = (it: WorthItem, nowIso: string, ck: string, sc?: string): Record<string, unknown> | undefined => {
  const s = settingsOf(it);
  return s ? settingsField({ ...s, at: nowIso, ck, ...(sc ? { sc } : {}) }) : it.w;
};

/**
 * The day a figure was last really given: at a check-in, at the set-up, or typed. Changing what moves an account confirms every account
 * at today's worked-out figure (its d), but nobody was asked, so this day stays. A loan left at its estimate keeps its d too (the estimate
 * counts from it) and has the day it was confirmed in pd.
 */
function checkedOn(it: WorthItem): string {
  const s = settingsOf(it);
  if (s) return s.ck !== null && s.ck < it.d ? s.ck : it.d; // never later than its own day (a clock that was ahead once)
  return it.pd > it.d ? it.pd : it.d;
}

/**
 * The earlier figure (p) an account keeps when it is confirmed at `value` without a check-in. A market value checked in this month keeps
 * how far it was from what the app expected; anything older is dropped, or it would show as a move of the market this month.
 */
function keptSurprise(it: WorthItem, value: number, todayIso: string): Pick<WorthItem, 'p' | 'pd'> {
  const none = { p: null, pd: '' };
  if (it.p === null || it.d <= dayBeforeMonth(todayIso) || !settingsOf(it)?.mk) return none;
  const p = round2(value - (it.a - it.p));
  return p < 0 ? none : { p, pd: it.pd };
}

/**
 * The accounts that work out below zero today (one you own holding less than nothing, or a card paid more than was owed, outside Settings). Their figure cannot be confirmed (an item you own cannot hold less than 0), so a
 * change leaves them on their own day; a change that would change their figure is refused (changeBlockedBy).
 */
export function belowZero(items: Goals, worked: Readonly<Record<string, Worked>>): Set<string> {
  return new Set(all(items).filter((i) => settingsOf(i) !== null && !worked[i.id]?.card && (worked[i.id]?.value ?? 0) < 0).map((i) => i.id));
}

/** The first account below zero whose figure a change would change (before and after, worked out the same way), or null. */
export function changeBlockedBy(items: Goals, before: Readonly<Record<string, Worked>>, after: Readonly<Record<string, Worked>>, except: ReadonlySet<string> = new Set()): { id: string; name: string; value: number } | null {
  for (const id of belowZero(items, before)) {
    if (except.has(id)) continue; // given a figure in this very change
    const was = before[id]!.value;
    if (after[id]?.value !== was) return { id, name: (items[id] as WorthItem).n, value: was };
  }
  return null;
}

/**
 * Change what moves an account (or set it up, or keep it by hand again) from today on. Every account is first confirmed at today's
 * worked-out figure, so the new routing does not reach back into payments already counted; an item set up now starts from its figure today.
 */
export function changeAccount(items: Goals, id: string, s: AccountSettings | null, worked: Readonly<Record<string, Worked>>, todayIso: string, nowIso: string): Goals {
  const cur = items[id];
  if (cur?.k !== 'w' || cur.x) return items;
  const out: Goals = { ...items };
  const low = belowZero(items, worked);
  for (const it of all(items)) {
    if (!settingsOf(it) && it.id !== id) continue;
    if (low.has(it.id)) continue; // below zero: left on its own day (2.4.1); before, it was set to 0, which made up money
    const value = Math.max(0, round2(figureOf(it, worked, todayIso)));
    out[it.id] = { ...it, a: value, d: todayIso, ...keptSurprise(it, value, todayIso), w: withAt(it, nowIso, checkedOn(it), todayIso), t: laterThan(it.t, nowIso) };
  }
  const old = settingsOf(cur);
  if (low.has(id) && s && old) { // its own figure cannot be confirmed: it keeps its day and moment (the caller checks the change leaves its figure)
    return setSettings(out, id, { ...s, at: old.at, ck: old.ck, sc: todayIso, fx: old.fx }, nowIso);
  }
  const given = checkedOn(cur);
  const checked = given < todayIso ? given : todayIso; // never ahead of today (a clock that was wrong once)
  // kept by hand: its day is the day its figure was last given; a loan's estimate counts from its day, so that stays today with its figure
  if (!s && cur.e === 0) out[id] = { ...(out[id] as WorthItem), d: checked };
  return setSettings(out, id, s ? { ...s, at: nowIso, ck: checked, sc: todayIso, fx: old?.fx ?? s.fx } : null, nowIso);
}

/** The earliest day a start date can go back to: what moves the accounts changed later than that, so earlier payments may be counted elsewhere. */
export function earliestStart(items: Goals): string | null {
  let day: string | null = null;
  for (const it of all(items)) {
    const sc = settingsOf(it)?.sc ?? null;
    if (sc !== null && (day === null || sc > day)) day = sc;
  }
  return day;
}

/**
 * Correct an account in its own form: its name, its kind, or the figure confirmed on its day. A figure typed wrong is put right as of that
 * day: the payments since still count on top of it, and it is not a check-in, so the difference is not a move of the market (what the app
 * expected stays, so a check-in typed wrong shows its real move).
 */
export function correctAccount(items: Goals, id: string, i: WorthInput, nowIso: string): WorthResult {
  const cur = items[id];
  if (cur?.k !== 'w' || cur.x) return { ok: false, error: tr('That item is gone.') };
  const c = checkWorth(i);
  if (!c.ok) return c;
  if (c.side !== cur.s) return { ok: false, error: tr('An item cannot change from owned to owed: remove it and add it again.') };
  return { ok: true, items: { ...items, [id]: { ...cur, n: c.name, c: c.cls, a: c.amount, e: c.emi, r: c.rate, t: laterThan(cur.t, nowIso) } } };
}

/** Save an item's own form: an account is corrected (above), anything else gets its new value today. */
export function editItem(items: Goals, id: string, i: WorthInput, todayIso: string, nowIso: string): WorthResult {
  const cur = items[id];
  const account = cur?.k === 'w' && settingsOf(cur) !== null;
  return account ? correctAccount(items, id, i, nowIso) : editWorthItem(items, id, i, todayIso, nowIso);
}

/** The figure an item's own form starts with: an account's as confirmed on its day; a loan's estimate today, so saving without a change does not put back an old balance. */
export const formFigure = (it: WorthItem, todayIso: string): number => (settingsOf(it) ? it.a : valueNow(it, todayIso));

// ---------------------------------------------------------------- the check-in
export type AskKind = 'market' | 'bank' | 'kept';
/** What the check-in asks: a market value, a bank balance to confirm, or an item kept by hand. expected: what the app works out now. */
export interface Ask { id: string; kind: AskKind; name: string; side: WorthItem['s']; expected: number; put: number }

/** The figures the app cannot know, in that order: market values, bank balances, then the items kept by hand (loans, everything else). */
export function checkInAsks(items: Goals, worked: Readonly<Record<string, Worked>>, todayIso: string): Ask[] {
  const order: Record<AskKind, number> = { market: 0, bank: 1, kept: 2 };
  const asks: Ask[] = [];
  for (const it of all(items)) {
    const s = settingsOf(it);
    const expected = figureOf(it, worked, todayIso);
    if (worked[it.id]?.card) continue; // its bill is the check
    if (!s) asks.push({ id: it.id, kind: 'kept', name: it.n, side: it.s, expected, put: 0 });
    else if (s.mk) asks.push({ id: it.id, kind: 'market', name: it.n, side: it.s, expected, put: worked[it.id]?.inflow ?? 0 });
    else if (it.s === 'a' && it.c === 'liquid') asks.push({ id: it.id, kind: 'bank', name: it.n, side: it.s, expected, put: 0 });
  }
  return asks.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
}

/**
 * What is dated today but was recorded before today (2.3.7) and is in today's worked-out figures (of these accounts), though it may not have
 * happened yet. The check-in names it, so a salary still to land is not taken for money that went out unlogged. Each once.
 */
export function recordedAhead(accounts: readonly Worked[], entries: readonly Entry[], settlements: readonly Settlement[], me: string | null, todayIso: string): { label: string; amount: number }[] {
  const before = (at: string) => isoDate(new Date(parseTs(at))) < todayIso;
  const counted = new Set(accounts.flatMap((w) => w.flows.filter((f) => f.date === todayIso).map((f) => f.entry)));
  const own = entries.filter((e) => counted.has(e.id) && before(e.created_at)).map((e) => ({ label: e.note ? e.note.split(' · ')[0]! : e.category, amount: e.amount }));
  const paid = settlements.filter((s) => counted.has(s.id) && before(s.created_at)).map((s) => ({ label: s.to_user === me ? tr('Paid back to you') : tr('You paid back'), amount: s.amount }));
  return [...own, ...paid];
}

/** In words, for the check-in and for confirming one account. Null when there is nothing. */
export const aheadText = (list: readonly { label: string; amount: number }[]): string | null =>
  (list.length > 0 ? tr('Already counted, dated today: {0}. If it has not happened yet, check in after it has.', list.map((a) => `${a.label} ${fmtINR(a.amount)}`).join(', ')) : null);

/** The accounts worked out for you at a check-in (deposits, cards, anything not asked), with their figure. */
export function workedForYou(items: Goals, worked: Readonly<Record<string, Worked>>, todayIso: string): { id: string; name: string; side: WorthItem['s']; value: number }[] {
  const asked = new Set(checkInAsks(items, worked, todayIso).map((a) => a.id));
  return all(items).filter((i) => (settingsOf(i) !== null || worked[i.id]?.card !== undefined) && !asked.has(i.id)).map((i) => ({ id: i.id, name: i.n, side: i.s, value: figureOf(i, worked, todayIso) }));
}

const validFigure = (n: number | undefined): n is number => n !== undefined && n >= 0 && round2(n) === n && n < 1e12;

/**
 * Save a check-in (or confirm one account). Only the accounts answered are confirmed at the figure given, today; the rest keep counting
 * from their own day. p keeps what the app expected (never below zero), adding up over the month: so with two check-ins in a month, a
 * market value's move is the sum of both surprises. Items kept by hand go through the usual check-in (a loan left at its estimate is
 * only confirmed).
 */
export function applyCheckIn(items: Goals, answers: Readonly<Record<string, number>>, worked: Readonly<Record<string, Worked>>, todayIso: string, nowIso: string): Goals {
  const accounts = all(items).filter((i) => settingsOf(i) !== null);
  const isAccount = new Set(accounts.map((i) => i.id));
  const kept = Object.fromEntries(Object.entries(answers).filter(([id]) => !isAccount.has(id)));
  const out = checkInWorth(items, kept, todayIso, nowIso);
  const monthStart = dayBeforeMonth(todayIso);
  for (const it of accounts) {
    const given = Object.hasOwn(answers, it.id) ? answers[it.id] : undefined;
    if (!validFigure(given)) continue;
    const expected = round2(figureOf(it, worked, todayIso));
    const again = it.d > monthStart && it.p !== null; // checked already this month: keep adding up its surprises
    let p: number | null = again ? round2(expected - (it.a - (it.p as number))) : expected;
    if (expected < 0 || p < 0) p = null;
    out[it.id] = { ...it, a: round2(given), d: todayIso, p, pd: again ? it.pd : it.d, w: withAt(it, nowIso, todayIso), t: laterThan(it.t, nowIso) };
  }
  return out;
}

/**
 * The set-up: what each account holds today, typed once. A fresh start: no figure before it is kept, so the first month does not show the
 * difference from an old typed value as a move of the market.
 */
export function startAccounts(items: Goals, figures: Readonly<Record<string, number>>, todayIso: string, nowIso: string): Goals {
  const out: Goals = { ...items };
  for (const [id, n] of Object.entries(figures)) {
    const it = items[id];
    if (it?.k !== 'w' || it.x || !validFigure(n)) continue;
    out[id] = { ...it, a: round2(n), d: todayIso, p: null, pd: '', w: withAt(it, nowIso, todayIso, todayIso), t: laterThan(it.t, nowIso) };
  }
  return out;
}

// ---------------------------------------------------------------- the start date (2.4.1)
/** Whether payments can be counted from a day of your choice: cash and bank worked out from payments (not a market value, no interest, not a card). */
export function canStartFrom(it: WorthItem, worked: Readonly<Record<string, Worked>>): boolean {
  const s = settingsOf(it);
  return s !== null && it.s === 'a' && it.c === 'liquid' && !s.mk && s.ir === 0 && !worked[it.id]?.card;
}

/** The day before: counting from a day means the figure is confirmed at the end of the day before it. */
export function dayBefore(day: string): string {
  const [y = 2000, m = 1, d = 1] = day.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d - 1));
}

/** The day after: an account confirmed at the end of one day counts the payments from the next. */
export function dayAfter(day: string): string {
  const [y = 2000, m = 1, d = 1] = day.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + 1));
}

/** The account counting from the start of `day`, holding `opening` then. What the payments since make of it is worked out as for any account. */
export function withStart(items: Goals, id: string, day: string, opening: number): Goals {
  const it = items[id];
  const s = it?.k === 'w' && !it.x ? settingsOf(it) : null;
  if (!s || it?.k !== 'w') return items;
  return { ...items, [id]: { ...it, a: round2(opening), d: dayBefore(day), p: null, pd: '', w: settingsField({ ...s, at: null }) } };
}

/** The earliest day a payment (or a settle-up, or Udhaar) reaches the account, counted from any day; null when none does. */
export function firstFlowDay(items: Goals, id: string, entries: readonly Entry[], me: string | null, todayIso: string, cash: readonly CashMove[] = [], cards?: CardsIn): string | null {
  const flows = workAccounts(withStart(items, id, '2000-01-01', 0), entries, me, todayIso, cash, cards)[id]?.flows ?? [];
  return flows.at(-1)?.date ?? null;
}

/**
 * Save a start date: the account counts from the start of `day`, holding `opening` then. `delta` is how far that moves today's figure, kept
 * for Why it moved. Refused for a day ahead, a figure below zero, or an account that cannot count from a day.
 */
export function startFrom(items: Goals, id: string, day: string, opening: number, delta: number, todayIso: string, nowIso: string): Goals {
  const it = items[id];
  const s = it?.k === 'w' && !it.x ? settingsOf(it) : null;
  if (!s || it?.k !== 'w' || it.s !== 'a' || it.c !== 'liquid' || s.mk || s.ir > 0 || !isValidDate(day) || day > todayIso || !validFigure(opening)) return items;
  const next = withStart(items, id, day, opening)[id] as WorthItem;
  const fx = Number.isFinite(delta) && round2(delta) !== 0 ? [...s.fx, { d: todayIso, a: round2(delta) }].slice(-MAX_FIXES) : s.fx;
  return { ...items, [id]: { ...next, w: settingsField({ ...s, at: null, fx }), t: laterThan(it.t, nowIso) } };
}

/** The day the check-in was last done in full: the earliest of the days its figures were last given (null before the first). */
export function lastCheckIn(items: Goals, worked: Readonly<Record<string, Worked>>, todayIso: string): string | null {
  const days = checkInAsks(items, worked, todayIso).map((a) => checkedOn(items[a.id] as WorthItem)).sort(byCodeUnit);
  return days[0] ?? null;
}

// ---------------------------------------------------------------- why it moved
export interface MovedLine { name: string; amount: number }
export interface WhyMoved {
  /** The day the figure at the start was recorded: payments, markets and interest count from the day after it (`since`). */
  from: string; since: string; start: number | null; end: number; change: number | null;
  saved: number; markets: number; interest: number; fixes: number; other: number; came: number; kept: number | null; moved: MovedLine[];
}

/** The last day of the month before today's: "this month" counts the payments dated after it, from the 1st. */
export function dayBeforeMonth(todayIso: string): string {
  const prev = shiftMonth(todayIso.slice(0, 7), -1);
  return `${prev}-${String(daysInMonth(prev)).padStart(2, '0')}`;
}

/** The figure at the start of a period: the last snapshot on or before its first day, and its day (null when the history starts later). */
function figureAt(items: Goals, day: string): { d: string; a: number } | null {
  const u = netUpdates(items).find((x) => x.d <= day);
  return u ? { d: u.d, a: u.a } : null;
}

// What a payment cost the person: all of a private one, their share of a shared one (paid by them or by someone else).
const myPart = (e: Entry, me: string | null): number => {
  if (!e.group_id) return e.amount;
  return me !== null && e.shares ? (e.shares[me] ?? 0) : 0;
};

// The period's payments: money received into the salary account, what the person spent (their part only, and only from money that is
// tracked), and money moved between their own accounts (by account id), which changed nothing.
function periodFlows(r: Routes, entries: readonly Entry[], me: string | null, from: string, todayIso: string): PeriodFlows {
  const p: PeriodFlows = { came: 0, spent: 0, moved: new Map() };
  for (const e of entries) {
    if (e.deleted_at || e.share_of || e.entry_date <= from || e.entry_date > todayIso) continue;
    if (!paidByMe(e, me)) p.spent = round2(p.spent + myPart(e, me)); // someone else paid: my share is in the group line
    else if (e.kind === 'in') p.came = round2(p.came + (tracksIncome(e, r) ? e.amount : 0));
    else countSpent(p, e, r, me);
  }
  return p;
}

interface PeriodFlows { came: number; spent: number; moved: Map<string, number> }

const tracksIncome = (e: Entry, r: Routes): boolean => {
  const card = landsOnCard(e, r);
  return card ? card.acc !== null : r.income !== null;
};

// What the person spent of a payment, and what of it only moved between their own accounts.
function countSpent(p: PeriodFlows, e: Entry, r: Routes, me: string | null): void {
  const src = sourceOf(e, r);
  const { to, moved } = targetOf(e, r);
  if (to && to !== src) p.moved.set(to, round2((p.moved.get(to) ?? 0) + moved));
  if (src && !to) p.spent = round2(p.spent + myPart(e, me));
  else if (src && to && src !== to) p.spent = round2(p.spent + e.amount - moved);
}

// How far market values moved at the check-ins in the period, and the interest estimated on deposits over it.
function growth(items: Goals, from: string, todayIso: string): { markets: number; interest: number } {
  let markets = 0;
  let interest = 0;
  for (const it of all(items)) {
    const s = settingsOf(it);
    if (s?.mk && it.p !== null && it.d > from) markets = round2(markets + it.a - it.p);
    if (s && s.ir > 0 && !s.mk) {
      const start = it.d > from ? it.d : from;
      interest = round2(interest + interestOn(it.a, s.ir, it.d, todayIso) - interestOn(it.a, s.ir, it.d, start));
    }
  }
  return { markets, interest };
}

/** What start dates changed by hand in the period moved the figures by (2.4.1): its own line, never saving or the market. */
function fixesIn(items: Goals, from: string, todayIso: string): number {
  let sum = 0;
  for (const it of all(items)) for (const f of settingsOf(it)?.fx ?? []) if (f.d > from && f.d <= todayIso) sum = round2(sum + f.a);
  return sum;
}

/** Whether a market value has not been checked in since `from` (one only set up since then has not been either): how far it moved is not known. */
export const marketUnchecked = (items: Goals, from: string): boolean =>
  all(items).some((it) => settingsOf(it)?.mk === true && (it.p === null || it.d <= from));

/**
 * Why net worth moved since `asked` (or since the last figure recorded before it, when none was recorded that day: the payments of the
 * days between belong to the change too, so everything counts from that figure's day and `since` names the first day counted): what was saved (money received less what you spent), markets (how far market values moved at the
 * check-ins), interest (estimated on deposits), the rest (items kept by hand, payments not logged), and the money moved between your own
 * accounts, which changed nothing.
 */
export function whyItMoved(items: Goals, entries: readonly Entry[], me: string | null, end: number, asked: string, todayIso: string, cards?: CardsIn): WhyMoved {
  const base = figureAt(items, asked);
  const from = base ? base.d : asked;
  const { came, spent, moved } = periodFlows(routes(items, cards), entries, me, from, todayIso);
  const { markets, interest } = growth(items, from, todayIso);
  const names = new Map(all(items).map((i) => [i.id, i.n]));
  const saved = round2(came - spent);
  const start = base ? base.a : null;
  const change = start === null ? null : round2(end - start);
  const fixes = fixesIn(items, from, todayIso);
  const other = change === null ? 0 : round2(change - saved - markets - interest - fixes);
  const lines = [...moved.entries()].map(([id, amount]) => ({ name: names.get(id) ?? '', amount })).sort((a, b) => b.amount - a.amount);
  return { from, since: dayAfter(from), start, end, change, saved, markets, interest, fixes, other, came, kept: came > 0 ? saved / came : null, moved: lines };
}
