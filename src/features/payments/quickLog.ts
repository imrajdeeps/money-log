// Small pure helpers of the Add expense form (the form itself is QuickLog.tsx).
import { catKey, monthOf } from '../../core/logic.ts';
import { monthLabel } from '../../core/format.ts';
import { tr } from '../../core/i18n.ts';

/** How many category chips the form shows; the rest are one tap away in "More categories". */
export const CHIP_CAP = 16;

/**
 * The categories as chips: the most used first (spelled as the person's own list spells them), then the rest in the list's order.
 * The chosen one is always among them, so a category picked from "More" shows as pressed.
 */
export function chipCategories(names: readonly string[], used: readonly string[], selected: string, cap: number = CHIP_CAP): string[] {
  const canonical = new Map(names.map((n) => [catKey(n), n]));
  const first = used.flatMap((u) => canonical.get(catKey(u)) ?? []);
  const all = [...new Set([...first, ...names])];
  const shown = all.slice(0, cap);
  const pick = selected && canonical.get(catKey(selected));
  return pick && !shown.includes(pick) ? [pick, ...shown.slice(0, cap - 1)] : shown;
}

/** The day before an ISO day (a calendar day, so a month or year end is handled). */
export function dayBefore(iso: string): string {
  const d = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) - 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Under the date, when a later day is picked: from when the payment, or the money received, counts. Null for today or an earlier day. */
export function upcomingNote(date: string | null, today: string, shared: boolean): string | null {
  if (date === null || date <= today) return null;
  const month = monthLabel(monthOf(date));
  return shared ? tr('Upcoming: it counts in {0}, and in what the group owes, from now on.', month) : tr('Upcoming: it counts in {0} from now on.', month);
}
