// The month the Month page shows, kept in the address (?m=2026-12) so a refresh, or the back button, stays on it (2.3.6). Pure.
import { MONTH_RE } from './logic.ts';

/** The month in an address: a real month, or none (this month) for anything else. */
export const monthInAddress = (m: unknown): string | undefined => (typeof m === 'string' && MONTH_RE.test(m) ? m : undefined);

/** What the address keeps: nothing for this month, so the plain page is always the month it is. */
export const addressMonth = (month: string, current: string): string | undefined => (month === current ? undefined : month);
