// Counting a friend's group expense in your own Month (version 1.31). Until now a shared expense reached your budget only if you made it
// yourself, or tapped "Add my share to my budget" on someone else's. With the switch on for a group, your share of what others add there
// counts by itself, FROM A DAY ON (the day the switch was turned on, or the day this first ran for a group that counts by default), so no
// past month changes by itself. The rule that keeps it honest: an expense you already added a share of by hand is never counted twice.
// Pure: no DOM, no storage.
import { monthLabel, shortDate } from './format.ts';
import { fmtINR, isIncome, monthOf, myShare, parseTs } from './logic.ts';
import type { Entry, NewEntryInput } from './logic.ts';
import type { Group } from './groups.ts';
import type { GroupKind } from './groupKinds.ts';
import { tr } from './i18n.ts';

export interface ShareChoice { on: boolean; from: string } // the person's own choice for one group, and the day it applies from
export type ShareSwitches = Record<string, ShareChoice>; // by group id; no entry = the default for the kind

/** Flatmates and couples share the running costs of one home, so their share counts unless switched off; a family or a trip does not. */
export const countsByDefault = (kind: GroupKind): boolean => kind === 'flatmates' || kind === 'couple';

/** The day counting starts for a group, or null when it does not count. `defaultFrom` is the day counting by default began on this phone. */
export function shareFrom(g: Pick<Group, 'id' | 'kind'>, sw: ShareSwitches, defaultFrom: string): string | null {
  const choice = sw[g.id];
  if (choice) return choice.on ? choice.from : null;
  return countsByDefault(g.kind) ? defaultFrom : null;
}

export const countsShare = (g: Pick<Group, 'id' | 'kind'>, sw: ShareSwitches, defaultFrom: string): boolean => shareFrom(g, sw, defaultFrom) !== null;

/** Version 2.1: turning the switch on counts from the start of this month by default, so this month's budget already has the group in it. */
export const monthStart = (todayIso: string): string => `${todayIso.slice(0, 8)}01`;

/** Which of the three choices a day is (Start of this month, Today, or Another day), for the chips on the group's settings. */
export function fromChoice(from: string, todayIso: string): 'month' | 'today' | 'pick' {
  if (from === monthStart(todayIso)) return 'month';
  return from === todayIso ? 'today' : 'pick';
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Anything that is not a map of group id to { on: true/false, from: a day } is no choices at all. */
export function cleanShareSwitches(v: unknown): ShareSwitches {
  const out: ShareSwitches = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
    const x = c as { on?: unknown; from?: unknown } | null;
    if (/^[0-9a-f-]{36}$/i.test(k) && x && typeof x.on === 'boolean' && typeof x.from === 'string' && DAY.test(x.from)) out[k.toLowerCase()] = { on: x.on, from: x.from };
  }
  return out;
}

/**
 * The extra budget entries: for each shared expense that someone else made, dated on or after the day counting started for its group, your
 * share as a private payment of your own (`share:<id>`), unless you already added it by hand (an entry of yours with share_of that id).
 * They exist only for the sums; they are not saved, not listed and not synced.
 */
export function shareEntries(
  groupEntries: readonly Entry[], mine: readonly Entry[], groups: readonly Pick<Group, 'id' | 'kind'>[], sw: ShareSwitches, me: string | null, defaultFrom: string,
): Entry[] {
  if (!me) return [];
  const from = new Map<string, string>();
  for (const g of groups) { const f = shareFrom(g, sw, defaultFrom); if (f !== null) from.set(g.id, f); }
  if (from.size === 0) return [];
  const added = new Set(mine.filter((e) => e.share_of && !e.deleted_at).map((e) => e.share_of));
  const out: Entry[] = [];
  for (const e of groupEntries) {
    const start = e.group_id ? from.get(e.group_id) : undefined;
    if (e.deleted_at || start === undefined || e.entry_date < start || e.owner_id === me || e.owner_id === null || added.has(e.id)) continue;
    const a = myShare(e, me);
    if (a <= 0) continue;
    out.push({ ...e, id: `share:${e.id}`, owner_id: me, group_id: null, paid_by: null, shares: null, amount: a, share_of: e.id, kind: 'out' });
  }
  return out;
}

// ---------------------------------------------------------------- a share added by hand whose expense changed since (2.3.5)
/**
 * "Add my share to my budget" makes a payment of your own, which stays as it was when the expense it came from is changed afterwards, and
 * while it exists the expense is not counted by itself. So the app says when the two no longer match; it never changes the payment itself.
 * moved: the expense is in another month now (another day of the same month changes no total). amount: your share is another figure. gone:
 * the expense was deleted, or you no longer share in it. Only an expense changed after you added your share is looked at: a day or a figure
 * you chose yourself when adding it is your own choice.
 */
export interface StaleShare { mine: Entry; of: Entry; share: number; moved: boolean; amount: boolean; gone: boolean }

/** What "Leave it as it is" remembers: the payment as it is against the expense as it is, so a later change of either is asked about again. */
export const keptKey = (s: StaleShare): string => [s.mine.id, s.mine.entry_date, s.mine.amount, s.of.entry_date, s.share].join('|');

function compareShare(mine: Entry, of: Entry, me: string): StaleShare | null {
  const share = of.deleted_at ? 0 : myShare(of, me);
  const gone = share <= 0;
  if (!gone && parseTs(of.updated_at) <= parseTs(mine.created_at)) return null; // gone is never a choice, so no clock decides it
  const moved = !gone && monthOf(of.entry_date) !== monthOf(mine.entry_date);
  const amount = !gone && share !== mine.amount;
  return gone || moved || amount ? { mine, of, share, moved, amount, gone } : null;
}

/** Your own payments, added from a friend's expense, that no longer match it, the newest first; not those you chose to leave. */
export function staleShares(mine: readonly Entry[], shared: readonly Entry[], me: string | null, kept: readonly string[] = []): StaleShare[] {
  if (!me) return [];
  const byId = new Map(shared.map((e) => [e.id, e]));
  const left = new Set(kept);
  return mine
    .flatMap((e) => {
      const of = e.share_of && !e.group_id && !e.deleted_at && !isIncome(e) ? byId.get(e.share_of) : undefined;
      return (of && compareShare(e, of, me)) ?? [];
    })
    .filter((s) => !left.has(keptKey(s)))
    .sort((a, b) => b.mine.entry_date.localeCompare(a.mine.entry_date) || a.mine.id.localeCompare(b.mine.id));
}

/** What "Update my share" changes in your payment: the figure, and the day only when the expense is in another month. */
export const shareFix = (s: StaleShare): Partial<NewEntryInput> => ({ amount: s.share, ...(s.moved ? { date: s.of.entry_date } : {}) });

/** What the expense is called: the first part of its note, or its category. */
export const shareName = (e: Entry): string => e.note.split(' · ')[0] || e.category;

/** In words: what changed, and what your budget still has. */
export function staleText(s: StaleShare): string {
  const name = shareName(s.of);
  const has = fmtINR(s.mine.amount);
  if (s.gone) return tr('{0} was deleted, or you no longer share in it. Your budget still has {1} of it.', name, has);
  if (!s.moved) return tr('Your share of {0} is {1} now. Your budget has {2}.', name, fmtINR(s.share), has);
  const month = monthLabel(monthOf(s.mine.entry_date));
  if (!s.amount) return tr('{0} is on {1} now. Your {2} of it is still in {3}.', name, shortDate(s.of.entry_date), has, month);
  return tr('{0} is on {1} now and your share is {2}. Your budget has {3} in {4}.', name, shortDate(s.of.entry_date), fmtINR(s.share), has, month);
}
