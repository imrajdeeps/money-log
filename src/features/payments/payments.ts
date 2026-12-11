// Search and filters behind the All payments sheet. Pure (no DOM, no storage) so the Node test runner can check them.
import { isIncome, myShare } from '../../core/logic.ts';
import type { Entry } from '../../core/logic.ts';
import { DEFAULT_SORT, comparePayments } from '../../core/paymentSort.ts';
import type { SortKey } from '../../core/paymentSort.ts';
import { byCodeUnit } from '../../core/textOrder.ts';

// '' means "any" for month, category and method; group is '' (any), 'private' (your own payments) or a group's id.
export interface PaymentFilter { q: string; month: string; category: string; method: string; group?: string }
export const NO_FILTER: PaymentFilter = { q: '', month: '', category: '', method: '', group: '' };

export const isFiltered = (f: PaymentFilter): boolean => f.q.trim() !== '' || f.month !== '' || f.category !== '' || f.method !== '' || Boolean(f.group);

// What a search word is looked for in: the category, note, method, and the amount (your share and, for a shared expense, the
// total) written without commas or the rupee sign, so "4500" finds ₹4,500.
function haystack(e: Entry, me: string | null): string {
  return [e.category, e.note, e.method, String(myShare(e, me)), String(e.amount)].filter(Boolean).join(' ').toLowerCase();
}

// In the chosen order (newest day first unless told otherwise). Every word of the search must be found (in any order); the month, category and method must match exactly
// (category without regard to case, as elsewhere in the app).
export function filterPayments(entries: Entry[], f: PaymentFilter, me: string | null, order: SortKey = DEFAULT_SORT): Entry[] {
  const words = f.q.toLowerCase().replace(/[₹,]/g, '').split(/\s+/).filter(Boolean);
  const cat = f.category.toLowerCase();
  return entries
    .filter((e) => (!f.month || e.entry_date.slice(0, 7) === f.month)
      && (!cat || e.category.toLowerCase() === cat)
      && (!f.method || e.method === f.method)
      && inGroup(e, f.group ?? '')
      && (words.length === 0 || words.every((w) => haystack(e, me).includes(w))))
    .sort(comparePayments(order, me));
}

// The group filter: '' is every payment, 'private' those in no group, else the payments of that group.
function inGroup(e: Entry, g: string): boolean {
  if (g === '') return true;
  return g === 'private' ? !e.group_id : e.group_id === g;
}

/** The list cut into days for the design's day headings: each day with its rows and what went out that day. Only for an order by date. */
export interface PaymentDay { date: string; rows: Entry[]; out: number }
export function paymentDays(rows: readonly Entry[], me: string | null, spending: (rows: Entry[]) => Entry[] = (r) => r): PaymentDay[] {
  const days: PaymentDay[] = [];
  for (const e of rows) {
    const last = days.at(-1);
    if (last && last.date === e.entry_date) last.rows.push(e);
    else days.push({ date: e.entry_date, rows: [e], out: 0 });
  }
  for (const d of days) d.out = totalShare(spending(d.rows), me);
  return days;
}

export const paymentMonths = (entries: Entry[]): string[] =>
  [...new Set(entries.map((e) => e.entry_date.slice(0, 7)))].sort((a, b) => byCodeUnit(b, a));

export function paymentCategories(entries: Entry[]): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) if (!seen.has(e.category.toLowerCase())) seen.set(e.category.toLowerCase(), e.category);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// What went out: the full amount of a private payment, your share of a shared one. Income is not in it.
export const totalShare = (entries: Entry[], me: string | null): number =>
  Math.round(entries.filter((e) => !isIncome(e)).reduce((n, e) => n + myShare(e, me), 0) * 100) / 100;

// What came in (income entries).
export const totalReceived = (entries: Entry[]): number =>
  Math.round(entries.filter(isIncome).reduce((n, e) => n + e.amount, 0) * 100) / 100;
