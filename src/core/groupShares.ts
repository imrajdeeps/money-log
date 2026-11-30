// Counting a friend's group expense in your own Month (version 1.31). Until now a shared expense reached your budget only if you made it
// yourself, or tapped "Add my share to my budget" on someone else's. With the switch on for a group, your share of what others add there
// counts by itself, FROM A DAY ON (the day the switch was turned on, or the day this first ran for a group that counts by default), so no
// past month changes by itself. The rule that keeps it honest: an expense you already added a share of by hand is never counted twice.
// Pure: no DOM, no storage.
import { monthLabel, shortDate } from './format.ts';
import { catKey, fmtINR, isIncome, monthOf, myShare, parseTs, round2 } from './logic.ts';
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

// What a friend added that you share in, with your share, unless you already added it by hand.
function friendShares(groupEntries: readonly Entry[], mine: readonly Entry[], me: string): { e: Entry; share: number }[] {
  const added = new Set(mine.filter((e) => e.share_of && !e.deleted_at).map((e) => e.share_of));
  return groupEntries
    .filter((e) => e.group_id && !e.deleted_at && e.owner_id !== me && e.owner_id !== null && !added.has(e.id))
    .map((e) => ({ e, share: myShare(e, me) }))
    .filter((x) => x.share > 0);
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
  const out: Entry[] = [];
  for (const { e, share: a } of friendShares(groupEntries, mine, me)) {
    const start = from.get(e.group_id!);
    if (start === undefined || e.entry_date < start) continue;
    out.push({ ...e, id: `share:${e.id}`, owner_id: me, group_id: null, paid_by: null, shares: null, amount: a, share_of: e.id, kind: 'out' });
  }
  return out;
}

// ---------------------------------------------------------------- what Month leaves out (2.3.9)
/**
 * Your share of what friends added in a group in a month, that is not in your Month: the group does not count (from null), or counts only
 * from a later day. ask: Month asks whether to count it; otherwise it only says so (a month that is over, a family or a trip that is off as
 * it starts, and what was left out on purpose). twin: a payment of your own that looks like one of them, so it may be in already.
 */
export interface LeftOut { id: string; name: string; what: string; amount: number; count: number; from: string | null; ask: boolean; twin: Entry | null }

/** What "Leave it out" remembers: the group with how it counts, so a later change of that is asked about again. */
export const leftKey = (id: string, from: string | null): string => `${id}|${from ?? 'off'}`;

export interface LeftOutInput {
  groupEntries: readonly Entry[]; mine: readonly Entry[]; groups: readonly Pick<Group, 'id' | 'kind' | 'name'>[]; sw: ShareSwitches;
  me: string | null; defaultFrom: string; month: string; today: string; kept: readonly string[]; shown?: (category: string) => boolean;
}

// A payment of your own, not a share of anything, of the same month, category and figure.
const twinOf = (e: Entry, share: number, mine: readonly Entry[]): Entry | undefined =>
  mine.find((m) => !m.deleted_at && !m.group_id && !m.share_of && !isIncome(m) && m.amount === share && monthOf(m.entry_date) === monthOf(e.entry_date) && catKey(m.category) === catKey(e.category));

/** shown: only the categories the page shows (it can be narrowed to one group of categories). */
export function leftOut(o: LeftOutInput): LeftOut[] {
  if (!o.me) return [];
  const shown = o.shown ?? (() => true);
  const shares = friendShares(o.groupEntries, o.mine, o.me).filter(({ e }) => monthOf(e.entry_date) === o.month && shown(e.category));
  return o.groups.flatMap((g) => {
    const from = shareFrom(g, o.sw, o.defaultFrom);
    const list = shares.filter(({ e }) => e.group_id === g.id && (from === null || e.entry_date < from));
    if (list.length === 0) return [];
    const settled = o.kept.includes(leftKey(g.id, from)) || (from === null && !countsByDefault(g.kind));
    const twin = list.map((x) => twinOf(x.e, x.share, o.mine)).find((m) => m !== undefined) ?? null;
    const amount = round2(list.reduce((n, x) => n + x.share, 0));
    return [{ id: g.id, name: g.name, what: shareName(list[0]!.e), amount, count: list.length, from, ask: !settled && o.month >= monthOf(o.today), twin }];
  });
}

/** The choice "Count it" makes: on, from the start of this month. Whatever was counted before still is: it was off, or started later. */
export const countFrom = (today: string): ShareChoice => ({ on: true, from: monthStart(today) });

/** In words: what friends added is not in this month, how much of it is yours, and why. */
export function leftOutText(l: LeftOut): string {
  const what = l.count === 1 ? l.what : tr('{0} and {1} more', l.what, l.count - 1);
  return l.from === null
    ? tr('{0} in {1} is not counted here (your share: {2}). In my month is off for this group on this device.', what, l.name, fmtINR(l.amount))
    : tr('{0} in {1} is not counted here (your share: {2}). On this device the group counts from {3}.', what, l.name, fmtINR(l.amount), shortDate(l.from));
}

/** When you seem to have logged it yourself already: counting it would count it twice. */
export const twinText = (m: Entry): string =>
  tr('You have a payment of your own like it: {0} {1}, {2}. If it is the same one, leave this out, or it counts twice.', m.note.split(' · ')[0] || m.category, fmtINR(m.amount), shortDate(m.entry_date));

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
