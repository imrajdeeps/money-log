// What the Month page keeps in its address: the group it shows (?g=Saving) and the month (?m=2026-12), so a refresh, or the back button,
// stays on them (2.3.6). Read here and not only in the route: the router hands on what its own check left out. Pure.
import { GROUPS, MONTH_RE } from './logic.ts';
import type { Group } from './logic.ts';

/** The month in an address: a real month, or none (this month) for anything else. */
export const monthInAddress = (m: unknown): string | undefined => (typeof m === 'string' && MONTH_RE.test(m) ? m : undefined);

/** The group in an address, or none (all of them). */
export const groupInAddress = (g: unknown): Group | undefined => GROUPS.find((x) => x === g);

/** What the address keeps: nothing for this month, so the plain page is always the month it is. */
export const addressMonth = (month: string, current: string): string | undefined => (month === current ? undefined : month);

/** The Month page's address for a group and a month, with only what is set. */
export const monthSearch = (g?: Group, m?: string): { g?: Group; m?: string } => ({ ...(g ? { g } : {}), ...(m ? { m } : {}) });
