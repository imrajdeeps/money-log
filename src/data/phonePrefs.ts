// The version 1.31 preferences that live on this phone only: which groups count your share in your own Month, your UPI id (and the ones
// typed for people you pay), and when you last looked at each group.
import { cleanShareSwitches } from '../core/groupShares.ts';
import type { ShareSwitches } from '../core/groupShares.ts';
import { cleanUpi } from '../core/upi.ts';
import { cleanReminderPrefs } from '../core/reminders.ts';
import type { ReminderPrefs } from '../core/reminders.ts';
import { loadReminderTime } from './reminderTime.ts';
import { localPref } from './localPref.ts';

export const shareSwitches = localPref<ShareSwitches>('money-log.count-shares', cleanShareSwitches, {});

/** The day counting a friend's share began on this phone for groups that count by default (set once, the first time it ran). */
export const sharesFrom = localPref<string>('money-log.shares-from', (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''), '');

/** The shares added by hand that the person chose to leave as they are although the expense changed (2.3.5, core/groupShares.ts keptKey). */
export const sharesKept = localPref<string[]>('money-log.shares-kept', (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 200).slice(-300) : []), []);

/** What Month leaves out that the person chose to leave out (2.3.9, core/groupShares.ts leftKey). */
export const leftKept = localPref<string[]>('money-log.left-out-kept', (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 100).slice(-200) : []), []);

/** Which automatic lines the person added to net worth: what friends owe (group balances) and money lent and borrowed (Udhaar). */
export interface WorthAuto { groups: boolean; udhaar: boolean }
export const worthAuto = localPref<WorthAuto>('money-log.worth-auto', (v) => {
  const x = (v ?? {}) as { groups?: unknown; udhaar?: unknown };
  return { groups: x.groups === true, udhaar: x.udhaar === true };
}, { groups: false, udhaar: false });

/** My own UPI id: shared only inside a reminder I send. */
export const myUpi = localPref<string>('money-log.upi', (v) => cleanUpi(v), '');

/** UPI ids typed for people I pay, by their user id (so "Pay" has an id after the first time). */
export const theirUpi = localPref<Record<string, string>>('money-log.upi-of', (v) => {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, id] of Object.entries(v as Record<string, unknown>)) { const c = cleanUpi(id); if (c && /^[0-9a-f-]{36}$/i.test(k)) out[k.toLowerCase()] = c; }
  return out;
}, {});

/** What I had seen in each group at my last look, by group id: the keys of its rows (see core/groupActivity.ts). */
export const groupSeen = localPref<Record<string, string[]>>('money-log.group-seen-keys', (v) => {
  const out: Record<string, string[]> = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
      if (/^[0-9a-f-]{36}$/i.test(k) && Array.isArray(list)) out[k.toLowerCase()] = list.filter((x): x is string => typeof x === 'string' && x.length < 100).slice(0, 400);
    }
  }
  return out;
}, {});

/** The net worth updates the person said are right ("It is right" on a Looks wrong? note), so the note does not come back. */
export const worthKept = localPref<string[]>('money-log.networth-kept', (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-200) : []), []);

/** The week recapped last on Home, so a dismissed recap does not come back. */
export const recapSeen = localPref<string>('money-log.recap-seen', (v) => (typeof v === 'string' ? v : ''), '');

// 2.5.6 (Android A3): the reminders this phone sets while Hisaab is closed. Off until turned on; the daily nudge starts at the time
// already chosen for the calendar reminder. Erase clears it (and so cancels the reminders).
export const reminderPrefs = localPref<ReminderPrefs>('money-log.reminders', (v) => cleanReminderPrefs(v, loadReminderTime()), cleanReminderPrefs(null, loadReminderTime()));

// The card used last for each kind (features/payments/payChoice.ts): the old account's card ids.
const LAST_CARDS = ['money-log.card.c', 'money-log.card.d'];

/** Erase on this device (and so Switch account): forget what belongs to the account (its groups, people, cards, net worth and UPI ids).
 *  How the app looks and sounds stays, as it belongs to the phone. */
export function clearAccountPrefs(): void {
  for (const p of [shareSwitches, sharesFrom, sharesKept, leftKept, worthAuto, worthKept, myUpi, theirUpi, groupSeen, recapSeen, reminderPrefs]) p.clear();
  for (const k of LAST_CARDS) try { localStorage.removeItem(k); } catch { /* nothing was stored */ }
}

// Version 2.0: "Play soft sounds" (Settings, Appearance). On unless the person turned it off; kept on this phone only.
export const soundsOn = localPref<boolean>('money-log.sounds', (v) => v !== false, true);

// Version 2.5: the Circle page's "Show udhaar amounts". Off until the person turns it on, so amounts are not on screen by surprise.
export const circleAmounts = localPref<boolean>('money-log.circle-amounts', (v) => v === true, false);

// Version 2.5: the Plan tab used last on this phone (null: the first one there is).
export type PlanTab = 'worth' | 'goals' | 'due';
export const planTab = localPref<PlanTab | null>('money-log.plan-tab', (v) => (v === 'worth' || v === 'goals' || v === 'due' ? v : null), null);
