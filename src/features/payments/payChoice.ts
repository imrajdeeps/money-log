// How a payment is paid, as the forms choose it (version 2.4): a way of paying, and for a card which one. Pure but for what the device
// remembers (the card used last), which is a convenience only.
import { BILL_CATEGORY, billCardOf, cardOf, isBillCategory, mainCard, usableCards } from '../../core/cards.ts';
import type { Card, CardKind, Cards } from '../../core/cards.ts';
import type { CardLink, LinkPatch } from '../../core/cardLinks.ts';
import { catKey } from '../../core/logic.ts';
import type { EntryKind, Method } from '../../core/logic.ts';
import { tr } from '../../core/i18n.ts';

export interface PayChoice { method: Method | null; card: string | null }

export type PayKind = 'UPI' | CardKind | 'Card' | 'Cash' | 'Other';
export const payKindName = (k: PayKind): string => {
  if (k === 'c') return tr('Credit card');
  if (k === 'd') return tr('Debit card');
  return k;
};

/** The kind of paying a choice is: a card by its kind, or Card when it names none. */
export function kindOf(cards: Cards, v: PayChoice): PayKind | null {
  if (v.method !== 'Card') return v.method;
  return cardOf(cards, v.card)?.y ?? 'Card';
}

/** The kinds to show: credit and debit when there are such cards, and Card when no credit card is set up or the choice names none. */
export function payKinds(cards: Cards, v: PayChoice): PayKind[] {
  const credit = usableCards(cards, 'c').length > 0;
  const debit = usableCards(cards, 'd').length > 0;
  const now = kindOf(cards, v);
  const out: PayKind[] = ['UPI'];
  if (credit || now === 'c') out.push('c');
  if (debit || now === 'd') out.push('d');
  if (!credit || now === 'Card') out.push('Card');
  return [...out, 'Cash', 'Other'];
}

/** The cards to show under a kind: those in use, and the chosen one when it no longer is. */
export function cardChoices(cards: Cards, v: PayChoice): Card[] {
  const kind = kindOf(cards, v);
  if (kind !== 'c' && kind !== 'd') return [];
  const list = usableCards(cards, kind);
  const chosen = cardOf(cards, v.card);
  return chosen && !list.some((c) => c.id === chosen.id) ? [...list, chosen] : list;
}

const KEY = (kind: CardKind): string => `money-log.card.${kind}`;

/** The card picked first: the one used last on this device, else the main one, else the first. */
export function firstCard(cards: Cards, kind: CardKind): Card | null {
  const list = usableCards(cards, kind);
  let last: string | null = null;
  try { last = localStorage.getItem(KEY(kind)); } catch { /* a remembered card is a convenience only */ }
  return list.find((c) => c.id === last) ?? list.find((c) => c.id === mainCard(cards)?.id) ?? list[0] ?? null;
}

export function rememberCard(cards: Cards, v: PayChoice): void {
  const c = v.method === 'Card' ? cardOf(cards, v.card) : null;
  if (!c) return;
  try { localStorage.setItem(KEY(c.y), c.id); } catch { /* as above */ }
}

/** The choice for a kind just tapped (tapped again: none). */
export function pickKind(cards: Cards, kind: PayKind, v: PayChoice): PayChoice {
  if (kindOf(cards, v) === kind) return { method: null, card: null };
  if (kind === 'c' || kind === 'd') return { method: 'Card', card: firstCard(cards, kind)?.id ?? null };
  return { method: kind, card: null };
}

/** A way of paying read from a message or a typed line: a card becomes the one used last, credit unless the words say debit. */
export function choiceFor(cards: Cards, method: Method | null, words = ''): PayChoice {
  if (method !== 'Card') return { method, card: null };
  return { method, card: (named(cards, words) ?? firstCard(cards, /\bdebit\b/i.test(words) && usableCards(cards, 'd').length > 0 ? 'd' : 'c'))?.id ?? null };
}

/** The card a text names: every word of its name of three letters or more is in it. */
export function named(cards: Cards, text: string, kind?: CardKind): Card | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const words = (c: Card) => c.n.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && w !== 'card' && w !== 'credit' && w !== 'debit' && w !== 'bank');
  return usableCards(cards, kind).find((c) => words(c).length > 0 && words(c).every((w) => t.includes(` ${w} `))) ?? null;
}

export interface PaySave { choice: PayChoice; kind: EntryKind; category: string; date: string; private: boolean; mine: boolean; billTo: string | null }

/** Whether this is a payment of a card's bill, and so has a card it pays. */
export const isBill = (cards: Cards, p: Pick<PaySave, 'kind' | 'category' | 'private'>): boolean => p.kind === 'out' && p.private && isBillCategory(cards, p.category);

/** The card the bill is for until one is picked. */
export const billDefault = (cards: Cards, category: string, date = ''): string | null =>
  billCardOf(cards, category, date || '9999-12-31')?.id ?? mainCard(cards)?.id ?? usableCards(cards, 'c')[0]?.id ?? null;

/** The way of paying to save from a message: one about a card's bill did not come from a card. */
export const messageMethod = (cards: Cards, p: Pick<PaySave, 'kind' | 'category' | 'private'>, method: Method | null): Method | null =>
  (method === 'Card' && isBill(cards, p) ? null : method);

/** What stops a save: a card's bill cannot be paid from a credit card. A category of the person's own says which card counts it as its bill (2.4.2). */
export function payProblem(cards: Cards, p: PaySave): string | null {
  return isBill(cards, p) && kindOf(cards, p.choice) === 'c' ? billOnCardText(cards, p.category, p.date) : null;
}

/** Why a payment of this category cannot go on a credit card, or null when it can (a category of the person's own counts from its card's set-up). */
export function billOnCardText(cards: Cards, category: string, date: string): string | null {
  if (catKey(category) === catKey(BILL_CATEGORY)) return tr('A card bill cannot be paid from a credit card. Choose UPI, a debit card, cash or other.');
  const own = billCardOf(cards, category, date || '9999-12-31');
  if (!own || (date !== '' && date < own.f)) return null; // before its set-up it is not that card's bill
  return tr('{0} counts as paying the {1} bill, so it cannot go on a credit card. Not a bill? Open the card in Settings, Cards, and tap Not a bill beside {0}.', category, own.n);
}

/**
 * What is kept beside the payment (nothing when no card is set up). On another card it is no longer on the bill it was moved to. paid: the card
 * it paid the bill of until now, also when nothing beside it names one (a repeat, an older device): saying the same one is no change.
 */
export function linkFor(cards: Cards, p: PaySave, before?: CardLink, paid: string | null = null): LinkPatch | undefined {
  if (Object.keys(cards).length === 0) return undefined;
  const bill = isBill(cards, p);
  const card = p.mine && p.choice.method === 'Card' ? p.choice.card : null;
  const to_card = bill ? p.billTo ?? billDefault(cards, p.category, p.date) : null;
  return { card, to_card, ...(before && before.card !== card ? { bill: null } : {}), ...(before && (before.to_card ?? paid) !== to_card ? { ahead: 0 as const } : {}) };
}
