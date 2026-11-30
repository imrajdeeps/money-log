// What the payment form checks before it saves, in the order it checks: the amount, category and date; then, for a shared expense, who
// paid and each person's share; then a payment that repeats every month. Each gives what to save or the first thing that is wrong.
import { computeShares } from '../../core/groups.ts';
import type { Member } from '../../core/groups.ts';
import { checkRecurInput } from '../../core/recurring.ts';
import { isValidDate, monthOf, parseAmount } from '../../core/logic.ts';
import type { EntryKind, Method, NewEntryInput } from '../../core/logic.ts';
import type { SplitState } from './SplitEditor.tsx';
import { tr } from '../../core/i18n.ts';

/** The latest day a payment can have: an expense, up to a year from today (2.3.1); money received, today (it has not come in before its day). */
export function latestDay(today: string, kind: EntryKind): string {
  if (kind === 'in') return today;
  const day = today.slice(4);
  return `${Number(today.slice(0, 4)) + 1}${day === '-02-29' ? '-02-28' : day}`; // the year after a leap year has no 29 February
}

/** What is wrong with the day of a payment, or null. */
export function dayProblem(date: string, today: string, kind: EntryKind): string | null {
  if (!isValidDate(date)) return tr('Pick a valid date.');
  if (date <= latestDay(today, kind)) return null;
  return kind === 'in' ? tr('Money received cannot be dated in the future.') : tr('The date can be at most a year from today.');
}

export type Basics = { amt: number; date: string } | { problem: string };

/** The amount, category and date typed, or the first thing wrong with them. A date left empty is today. */
export function readBasics(amountText: string, category: string, date: string | null, today: string, kind: EntryKind): Basics {
  const amt = parseAmount(amountText);
  if (amt === null) return { problem: amountText.trim() === '' ? tr('Enter an amount.') : tr('Amount must be a positive number with at most 2 decimals.') };
  if (!category) return { problem: tr('Pick a category.') };
  const d = date ?? today;
  const problem = dayProblem(d, today, kind);
  return problem ? { problem } : { amt, date: d };
}

export type SharedPart = { group: NewEntryInput['group'] } | { problem: string };

/** The group part of an expense: none for a private payment; for a shared one, who paid and each person's share, or what is wrong with the split. */
export function sharedPart(o: { groupId: string; me: string | null; split: SplitState | null; people: readonly Member[]; amt: number }): SharedPart {
  if (!o.groupId) return { group: null };
  if (!o.me || !o.split) return { problem: tr('Sign in to share an expense with a group.') };
  const r = computeShares(o.split.mode, o.amt, o.people.map((m) => m.user_id), new Set(o.split.included), o.split.values);
  if (!r.shares) return { problem: r.problem };
  if (o.split.paidBy !== o.me && !(o.me in r.shares)) return { problem: tr('You can only record an expense that you paid or share in.') };
  return { group: { group_id: o.groupId, paid_by: o.split.paidBy, shares: r.shares } };
}

export type RecurInput = Parameters<typeof checkRecurInput>[0];
export type RepeatPart = { recur: RecurInput | null } | { problem: string };

/**
 * A payment that repeats every month, checked first so that nothing is half done. A private one can start in a later month; a shared
 * one starts this month (the server sets it up together with its first expense and refuses a later month).
 */
export function repeatPart(o: { repeat: boolean; groupId: string; category: string; amt: number; date: string; today: string; method: Method | null; note: string }): RepeatPart {
  if (!o.repeat) return { recur: null };
  if (o.groupId) {
    const later = monthOf(o.date) > monthOf(o.today);
    return later ? { problem: tr('A shared expense that repeats starts this month. Pick a day this month, or untick Repeat every month.') } : { recur: null };
  }
  const recur: RecurInput = { category: o.category, amount: o.amt, day: Number(o.date.slice(8, 10)), method: o.method, note: o.note };
  const problem = checkRecurInput(recur);
  return problem ? { problem } : { recur };
}
