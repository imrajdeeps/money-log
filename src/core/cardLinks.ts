// What is kept beside a payment about a card (version 2.4): the card it was paid with, how the person paid one that somebody else added,
// the card a bill payment pays, the bill it was moved to, and whether it was paid ahead. One private row per payment, the latest change
// wins. For an expense somebody else added it also keeps the amount and day, so leaving the group does not change what is owed on the
// card. Pure.
import { METHODS, UUID_RE, isValidDate, laterThan, parseTs, round2 } from './logic.ts';
import type { Method } from './logic.ts';

export interface CardLink {
  id: string; // the payment's id
  how: Method | null; // how the person paid (one somebody else added, or logged from a repeat)
  card: string | null; // the card it was paid with
  to_card: string | null; // a bill payment: the card it pays
  bill: string | null; // moved to the bill of this statement day
  ahead: 0 | 1; // what was paid above what was owed was paid ahead
  amount: number | null; // kept for an expense somebody else added
  day: string | null;
  updated_at: string;
  dirty: 0 | 1;
}
export type CardLinks = Record<string, CardLink>;
export type LinkPatch = Partial<Pick<CardLink, 'how' | 'card' | 'to_card' | 'bill' | 'ahead' | 'amount' | 'day'>>;

const EMPTY = { how: null, card: null, to_card: null, bill: null, ahead: 0, amount: null, day: null } as const;

export const linkOf = (links: CardLinks, id: string): CardLink | undefined => (Object.hasOwn(links, id) ? links[id] : undefined);

const FIELDS = ['how', 'card', 'to_card', 'bill', 'ahead', 'amount', 'day'] as const;

/** Change what is kept beside a payment. Nothing is written when nothing changes (and none is made only to hold nothing). */
export function setLink(links: CardLinks, id: string, patch: LinkPatch, nowIso: string): CardLinks {
  const prev = linkOf(links, id);
  const base = prev ?? { id, ...EMPTY, updated_at: nowIso, dirty: 1 as const };
  const next: CardLink = { ...base, ...patch, updated_at: prev ? laterThan(prev.updated_at, nowIso) : nowIso, dirty: 1 };
  return FIELDS.every((f) => base[f] === next[f]) ? links : { ...links, [id]: next };
}

/**
 * Write what the app itself keeps beside payments (a copy of a friend's expense). Stamped just after what was there, not with the time now, so
 * it never wins over something the person chose on another device in between.
 */
export const keepLink = (links: CardLinks, id: string, patch: LinkPatch): CardLinks => setLink(links, id, patch, '2000-01-01T00:00:00.000Z');

/** Put back what was kept beside a payment before a change (undo): nothing, when there was nothing. */
export const restoreLink = (links: CardLinks, id: string, before: CardLink | undefined, nowIso: string): CardLinks => {
  if (!before && !linkOf(links, id)) return links;
  const { how, card, to_card, bill, ahead, amount, day } = before ?? EMPTY;
  return setLink(links, id, { how, card, to_card, bill, ahead, amount, day }, nowIso);
};

/** The later change wins, this device's on a tie. */
export function mergeLinks(local: CardLinks, remote: readonly CardLink[]): CardLinks {
  const out: CardLinks = { ...local };
  for (const r of remote) {
    const cur = linkOf(out, r.id);
    if (!cur || parseTs(r.updated_at) > parseTs(cur.updated_at)) out[r.id] = { ...r, dirty: 0 };
  }
  return out;
}

/** The rows of a backup: the later change wins, and what changes here has to go up. */
export function restoreLinks(local: CardLinks, backup: CardLinks): CardLinks {
  const out = mergeLinks(local, Object.values(backup));
  for (const [id, l] of Object.entries(out)) if (l !== linkOf(local, id)) out[id] = { ...l, dirty: 1 };
  return out;
}

/** Mark rows as sent, unless they changed while they were on their way. */
export function markSent(links: CardLinks, sent: readonly CardLink[]): CardLinks {
  const out: CardLinks = { ...links };
  for (const s of sent) {
    const cur = linkOf(out, s.id);
    if (cur && cur.updated_at === s.updated_at) out[s.id] = { ...cur, dirty: 0 };
  }
  return out;
}

/** The same rows under the payments' new ids (a backup restored into another account gives them new ones). */
export function rekeyLinks(links: CardLinks, ids: ReadonlyMap<string, string>): CardLinks {
  const out: CardLinks = { ...links };
  for (const [from, to] of ids) {
    const cur = linkOf(out, from);
    if (!cur) continue;
    delete out[from];
    out[to] = { ...cur, id: to, amount: null, day: null, dirty: 1 };
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const CARD_RE = UUID_RE;
const uuidOrNull = (v: unknown): v is string | null | undefined => v === null || v === undefined || (typeof v === 'string' && CARD_RE.test(v));
const dateOrNull = (v: unknown): v is string | null | undefined => v === null || v === undefined || isValidDate(v);
const methodOrNull = (v: unknown): v is Method | null | undefined => v === null || v === undefined || (METHODS as readonly unknown[]).includes(v);
const toAmount = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && round2(n) === n ? n : null;
};

/** One row from the server or a backup; null when anything about it is wrong. */
export function cleanLink(v: any): CardLink | null {
  if (!v || typeof v.id !== 'string' || !UUID_RE.test(v.id) || !Number.isFinite(parseTs(v.updated_at))) return null;
  if (!uuidOrNull(v.card) || !uuidOrNull(v.to_card) || !dateOrNull(v.bill) || !dateOrNull(v.day) || !methodOrNull(v.how)) return null;
  const amount = toAmount(v.amount);
  const day = amount === null ? null : v.day ?? null;
  return { id: v.id.toLowerCase(), how: v.how ?? null, card: v.card ?? null, to_card: v.to_card ?? null, bill: v.bill ?? null, ahead: v.ahead === true || v.ahead === 1 ? 1 : 0, amount: day === null ? null : amount, day, updated_at: v.updated_at, dirty: v.dirty === 1 ? 1 : 0 };
}

/** The rows of a backup, or of what is kept on the device. */
export function cleanLinks(p: any): CardLinks {
  const out: CardLinks = {};
  if (!p || typeof p !== 'object') return out;
  for (const v of Object.values(p)) {
    const l = cleanLink(v);
    if (l) out[l.id] = l;
  }
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
