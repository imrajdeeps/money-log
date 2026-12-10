// Renaming one of the person's own categories, or merging it into another (version 2.5.2; docs/prd-rename-category.md). Categories are
// matched by name everywhere, so a rename carries the name to everything that keeps it: the person's own payments outside groups (spending
// only), repeats, the credit cards whose bill is logged under it, goals that count its payments, and the net worth accounts its payments go
// into. Group expenses keep their name: they belong to the group. A merge that would change what payments are (a card's bill, or money
// into an account, on one side only) is refused. Pure: the app writes each part.
import { checkRename } from './categories.ts';
import type { Mine, RenameCheck } from './categories.ts';
import { BILL_CATEGORY, creditCards } from './cards.ts';
import type { Cards } from './cards.ts';
import { setSettings, settingsOf } from './accounts.ts';
import type { Goals } from './goals.ts';
import type { Recurring } from './recurring.ts';
import { worthLocked } from './features.ts';
import { catKey, editEntry, isMine, laterThan } from './logic.ts';
import type { Entry } from './logic.ts';
import { tr } from './i18n.ts';

export interface RenameData { mine: Mine; cards: Cards; goals: Goals; recurring: Recurring; entries: readonly Entry[]; me: string | null }
export type RenameReady = Extract<RenameCheck, { ok: true }> & { payments: string[]; shown: number; repeats: number; goals: number };
// again: the rename was worked out anew after syncing and came out different, so it was not done; this is what it would be now.
export type RenamePlan = RenameReady | { ok: false; error: string; again?: RenameReady };

/** Whether the Rename button shows: the person's own categories, less the one card bills are logged under (the app needs that name). */
export const canRename = (name: string, source: 'builtin' | 'mine'): boolean => source === 'mine' && catKey(name) !== catKey(BILL_CATEGORY);

// Where a category's payments go besides spending: the card whose bill it is ('bill' for the built-in one), and the accounts it pays into.
const billCardOf = (cards: Cards, name: string): string => {
  const k = catKey(name);
  if (k === catKey(BILL_CATEGORY)) return 'bill';
  return creditCards(cards).find((c) => c.cats.some((x) => catKey(x) === k))?.id ?? '';
};
const accountsOf = (goals: Goals, name: string): string => {
  const k = catKey(name);
  return Object.values(goals).filter((g) => g.k === 'w' && !g.x && (settingsOf(g)?.cat ?? []).some((c) => catKey(c) === k)).map((g) => g.id).sort((a, b) => a.localeCompare(b)).join(',');
};

/** The payments a rename moves: the person's own, outside groups, spending, in that category (deleted ones too, so an undo keeps the new name). */
export const paymentsToMove = (entries: readonly Entry[], me: string | null, from: string): Entry[] => {
  const k = catKey(from);
  return entries.filter((e) => isMine(e, me) && e.group_id === null && e.kind !== 'in' && catKey(e.category) === k);
};

/** What renaming `from` to `rawTo` would do, or why it cannot. */
export function planRename(d: RenameData, from: string, rawTo: string): RenamePlan {
  const c = checkRename(d.mine, from, rawTo);
  if (!c.ok) return c;
  if (c.kind !== 'spelling' && catKey(c.from) === catKey(BILL_CATEGORY)) return { ok: false, error: tr('Card bills need the name {0}.', BILL_CATEGORY) };
  if (catKey(c.to) === catKey(BILL_CATEGORY)) return { ok: false, error: tr('Payments cannot be moved into {0}.', BILL_CATEGORY) };
  const accounts = accountsOf(d.goals, c.from);
  // A merge, or a name a card or an account still holds (one removed from the pickers keeps its place there): both sides must go to the same place.
  const toCard = billCardOf(d.cards, c.to);
  const toAccounts = accountsOf(d.goals, c.to);
  const held = toCard !== '' || toAccounts !== '';
  if (c.kind !== 'spelling' && (c.kind === 'merge' || held) && (billCardOf(d.cards, c.from) !== toCard || accounts !== toAccounts)) {
    return { ok: false, error: tr("{0} and {1} count differently: one is a card's bill or goes into a net worth account. Change that first, then merge.", c.from, c.to) };
  }
  if (accounts !== '' && c.kind !== 'spelling' && worthLocked(d.goals)) return { ok: false, error: tr('Net worth is kept by a newer version of Hisaab on this device. Rename it there.') };
  const moved = c.kind === 'spelling' ? [] : paymentsToMove(d.entries, d.me, c.from);
  const repeats = Object.values(d.recurring).filter((r) => !r.x && catKey(r.c) === catKey(c.from)).length;
  const goals = Object.values(d.goals).filter((g) => g.k === 'g' && !g.x && catKey(g.c) === catKey(c.from)).length;
  return { ...c, payments: moved.map((e) => e.id), shown: moved.filter((e) => !e.deleted_at).length, repeats, goals };
}

// A list of names with `from` replaced by `to`, each name once.
function swapName(list: readonly string[], from: string, to: string): string[] {
  const k = catKey(from);
  const out: string[] = [];
  for (const n of list.map((x) => (catKey(x) === k ? to : x))) if (!out.some((o) => catKey(o) === catKey(n))) out.push(n);
  return out;
}

export function renameRecurring(items: Recurring, from: string, to: string, nowIso: string): Recurring {
  const k = catKey(from);
  let out = items;
  for (const r of Object.values(items)) if (catKey(r.c) === k && r.c !== to) out = { ...out, [r.id]: { ...r, c: to, t: laterThan(r.t, nowIso) } };
  return out;
}

export function renameCards(cards: Cards, from: string, to: string, nowIso: string): Cards {
  const k = catKey(from);
  let out = cards;
  for (const c of creditCards(cards)) {
    if (!c.cats.some((x) => catKey(x) === k)) continue;
    out = { ...out, [c.id]: { ...c, cats: swapName(c.cats, from, to), t: laterThan(c.t, nowIso) } };
  }
  return out;
}

/** Goals that count the category's payments, and the net worth accounts its payments go into (a card's line among them). */
export function renameGoals(items: Goals, from: string, to: string, nowIso: string): Goals {
  const k = catKey(from);
  let out = items;
  for (const g of Object.values(items)) {
    if (g.k === 'g' && catKey(g.c) === k) out = { ...out, [g.id]: { ...g, c: to, t: laterThan(g.t, nowIso) } };
    const s = g.k === 'w' && !g.x ? settingsOf(g) : null;
    if (s?.cat.some((c) => catKey(c) === k)) out = setSettings(out, g.id, { ...s, cat: swapName(s.cat, from, to) }, nowIso);
  }
  return out;
}

export const renamedPayment = (e: Entry, to: string, nowIso: string): Entry => editEntry(e, { category: to }, nowIso);
