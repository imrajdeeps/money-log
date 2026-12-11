// Reminders the Android app sets on the phone itself, so they arrive while Hisaab is closed (2.5.6, Android A3; docs/prd-android.md).
// This file only works out which reminders to set for the next days, and their words: the app cancels every pending one and sets these
// again whenever it opens, the data changes or a setting does. Pure: no clock, no storage, no Android.
import type { DueItem } from './blocks.ts';
import type { OpenTarget } from './notifications.ts';
import { DUE_LEAD_DAYS } from './notifications.ts';
import { dueRelative } from './blocks.ts';
import { daysAfter } from './cards.ts';
import { shortDate } from './format.ts';
import { fmtINR } from './logic.ts';
import { scheduledDate } from './recurring.ts';
import type { RecurItem } from './recurring.ts';
import { tr } from './i18n.ts';

export type ReminderKind = 'daily' | 'bills' | 'due' | 'repeats';
export const REMINDER_KINDS: readonly ReminderKind[] = ['daily', 'bills', 'due', 'repeats'];

/** How many days ahead reminders are set (today counts as the first). After them comes one asking to open the app. */
export const REMINDER_DAYS = 7;
/** When bills, due items and repeats are reminded; the daily nudge comes at the person's own time. */
export const MORNING = '10:00';

/** Where tapping a reminder goes: a page the bell can open, or Add expense. */
export type ReminderTarget = OpenTarget | { to: 'add' };

export interface Reminder {
  id: number; // Android's notification id: the same reminder keeps the same id
  day: string; // YYYY-MM-DD, on the phone's clock
  time: string; // HH:MM
  title: string;
  body: string;
  open: ReminderTarget;
}

/** A card's bill still to pay (as dueBills gives them). */
export interface BillIn { cardId: string; name: string; due: string; left: number }
/** A repeat still to log, on the day it is due (this month's or next month's). */
export interface RepeatIn { id: string; name: string; date: string; amount: number }

export interface ReminderInput {
  today: string; // YYYY-MM-DD
  now: string; // HH:MM, the phone's time: a reminder for a time already gone today is left out
  dailyTime: string; // HH:MM
  loggedToday: boolean; // something was logged today: no daily nudge today
  kinds: ReadonlySet<ReminderKind>;
  amounts: boolean; // amounts in the words (off: the lock screen shows none)
  dueItems: readonly DueItem[];
  bills: readonly BillIn[];
  repeats: readonly RepeatIn[];
}

// FNV-1a, folded into Android's positive 31-bit ids. Two keys landing on one id would only make one reminder replace the other.
export function reminderId(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 0x7fffffff || 1;
}

const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

// The days a dated thing is reminded: DUE_LEAD_DAYS before, and on the day.
const leadDays = (due: string): string[] => [daysAfter(due, -DUE_LEAD_DAYS), due];

// The words of the second line: the amount, or (amounts off) a line that gives none away.
function amountLine(amounts: boolean, amount: number | null, by: string, hidden: string): string {
  if (!amounts || amount === null) return hidden;
  return `${fmtINR(amount)} · ${shortDate(by)}`;
}

function dailyReminders(i: ReminderInput, days: readonly string[]): Reminder[] {
  return days
    .filter((day) => day !== i.today || !i.loggedToday)
    .map((day) => ({
      id: reminderId(`daily:${day}`), day, time: i.dailyTime,
      title: tr("Log today's spending"), body: tr('Nothing logged yet today. It takes a few seconds.'), open: { to: 'add' },
    }));
}

function billReminders(i: ReminderInput): Reminder[] {
  return i.bills.filter((b) => b.left > 0).flatMap((b) => leadDays(b.due).map((day): Reminder => {
    const days = daysFrom(day, b.due);
    return {
      id: reminderId(`bill:${b.cardId}:${b.due}:${day}`), day, time: MORNING,
      title: days === 0 ? tr('{0} bill is due today', b.name) : tr('{0} bill is due {1}', b.name, dueRelative(days)),
      body: amountLine(i.amounts, b.left, b.due, tr('Tap to see what is left to pay.')),
      open: { to: 'card', id: b.cardId },
    };
  }));
}

function dueReminders(i: ReminderInput): Reminder[] {
  return i.dueItems.flatMap((item) => {
    if (item.done || !item.due) return [];
    const due = item.due;
    return leadDays(due).map((day): Reminder => {
      const days = daysFrom(day, due);
      return {
        id: reminderId(`due:${item.k}:${due}:${day}`), day, time: MORNING,
        title: days === 0 ? tr('{0} is due today', item.title) : tr('{0} is due {1}', item.title, dueRelative(days)),
        body: amountLine(i.amounts, item.amount, due, tr('Open Plan to mark it done.')),
        open: { to: 'plan', part: 'due' },
      };
    });
  });
}

function repeatReminders(i: ReminderInput): Reminder[] {
  return i.repeats.map((r) => ({
    id: reminderId(`repeat:${r.id}:${r.date}`), day: r.date, time: MORNING,
    title: tr('{0} is due to log today', r.name),
    body: amountLine(i.amounts, r.amount, r.date, tr('Log it or skip it in Hisaab.')),
    open: { to: 'settings', part: 'recurring' },
  }));
}

/**
 * The reminders to set now: those of the kinds turned on, from today for REMINDER_DAYS days, none at a time already gone, oldest first;
 * then one on the day after asking to open Hisaab (only it sets more). Nothing at all when every kind is off.
 */
export function plannedReminders(i: ReminderInput): Reminder[] {
  if (i.kinds.size === 0) return [];
  const days = Array.from({ length: REMINDER_DAYS }, (_, n) => daysAfter(i.today, n));
  const last = days[days.length - 1];
  const kinds: Record<ReminderKind, () => Reminder[]> = {
    daily: () => dailyReminders(i, days),
    bills: () => billReminders(i),
    due: () => dueReminders(i),
    repeats: () => repeatReminders(i),
  };
  const soon = REMINDER_KINDS.filter((k) => i.kinds.has(k))
    .flatMap((k) => kinds[k]())
    .filter((r) => r.day >= i.today && r.day <= last && (r.day > i.today || r.time > i.now));
  const unique = [...new Map(soon.map((r) => [r.id, r])).values()];
  unique.sort((a, b) => `${a.day} ${a.time}`.localeCompare(`${b.day} ${b.time}`) || a.id - b.id);
  const after = daysAfter(i.today, REMINDER_DAYS);
  unique.push({
    id: reminderId('keep-coming'), day: after, time: i.dailyTime,
    title: tr('Open Hisaab to keep reminders coming'), body: tr('Reminders are set a week at a time, each time Hisaab opens.'), open: { to: 'add' },
  });
  return unique;
}

/** The repeats still to log whose day falls in the reminder days: this month's and next month's. */
export function repeatsAhead(items: readonly RecurItem[], today: string): RepeatIn[] {
  const last = daysAfter(today, REMINDER_DAYS - 1);
  const months = [...new Set([today.slice(0, 7), last.slice(0, 7)])];
  return items.filter((it) => !it.x).flatMap((it) => months
    .filter((m) => it.l < m)
    .map((m) => ({ id: it.id, name: it.c, amount: it.a, date: scheduledDate(it, m) }))
    .filter((r) => r.date >= today && r.date <= last));
}

// ---------------------------------------------------------------- the settings, and what a tapped reminder carries

/** The choices on this phone: reminders on at all, the kinds turned off, the daily nudge's time, amounts in the words. */
export interface ReminderPrefs { on: boolean; off: ReminderKind[]; time: string; amounts: boolean }

const isKind = (v: unknown): v is ReminderKind => REMINDER_KINDS.includes(v as ReminderKind);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** What was stored, checked: anything unknown falls back (off, every kind, the given time, no amounts). */
export function cleanReminderPrefs(raw: unknown, time: string): ReminderPrefs {
  const o = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
  return {
    on: o.on === true,
    off: Array.isArray(o.off) ? [...new Set(o.off.filter(isKind))] : [],
    time: typeof o.time === 'string' && TIME_RE.test(o.time) ? o.time : time,
    amounts: o.amounts === true,
  };
}

/** The kinds turned on. */
export const kindsOn = (p: ReminderPrefs): Set<ReminderKind> => new Set(REMINDER_KINDS.filter((k) => !p.off.includes(k)));

const PLAN_PARTS = ['due', 'goals', 'networth'];
const SETTINGS_PARTS = ['recurring', 'backup', 'account', 'password'];

/** Where a tapped reminder asked to go, checked (it comes back through Android): anything else opens nothing. */
export function readTarget(raw: unknown): ReminderTarget | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id.length > 0 && o.id.length < 100 ? o.id : null;
  switch (o.to) {
    case 'add': return { to: 'add' };
    case 'month': return { to: 'month' };
    case 'plan': return PLAN_PARTS.includes(o.part as string) ? { to: 'plan', part: o.part as 'due' | 'goals' | 'networth' } : null;
    case 'settings': return SETTINGS_PARTS.includes(o.part as string) ? { to: 'settings', part: o.part as 'recurring' | 'backup' | 'account' | 'password' } : null;
    case 'card': return id ? { to: 'card', id } : null;
    case 'group': return id ? { to: 'group', id } : null;
    default: return null;
  }
}
