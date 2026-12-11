// Display formatting only (the money and date rules live in logic.ts).
import { getLang } from './i18n.ts';

// Dates and times follow the chosen language (Hindi writes the month names in Devanagari; Hinglish keeps the English ones).
const made = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const locale = getLang() === 'hi' ? 'hi-IN' : 'en-IN';
  const k = `${locale}|${key}`;
  let f = made.get(k);
  if (!f) { f = new Intl.DateTimeFormat(locale, opts); made.set(k, f); }
  return f;
}
const dayMonth = () => fmt('dm', { day: 'numeric', month: 'short' });
const dayMonthYear = () => fmt('dmy', { day: 'numeric', month: 'short', year: 'numeric' });
const monthYear = () => fmt('my', { month: 'long', year: 'numeric' });
const clock = () => fmt('clock', { hour: '2-digit', minute: '2-digit' });
const dateTime = () => fmt('dt', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function parts(iso: string): [number, number, number] {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return [y, m, d];
}

export function shortDate(iso: string): string {
  const [y, m, d] = parts(iso);
  const date = new Date(y, m - 1, d);
  return (y === new Date().getFullYear() ? dayMonth() : dayMonthYear()).format(date);
}

/** "24 Sept 2026": a day with its year, always. */
export function longDate(iso: string): string {
  const [y, m, d] = parts(iso);
  return dayMonthYear().format(new Date(y, m - 1, d));
}

/** "Sept": a month's short name, for the labels under a chart. */
export function shortMonth(iso: string): string {
  const [y, m] = parts(iso);
  return fmt('m', { month: 'short' }).format(new Date(y, m - 1, 1));
}

/** "Tuesday, 24 Nov": a day heading in a list of payments, in the chosen language. */
export function dayHeading(iso: string): string {
  const [y, m, d] = parts(iso);
  const date = new Date(y, m - 1, d);
  return `${fmt('wl', { weekday: 'long' }).format(date)}, ${shortDate(iso)}`;
}

export function monthLabel(key: string): string {
  const [y, m] = parts(`${key}-01`);
  return monthYear().format(new Date(y, m - 1, 1));
}

/** A moment as "11 Nov, 4:12 pm", in the chosen language. */
export function dateTimeLabel(ms: number): string {
  return dateTime().format(new Date(ms));
}

export function clockLabel(ms: number): string {
  return clock().format(new Date(ms));
}

export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 1,23,456 as "₹1.2L", 4,50,00,000 as "₹4.5Cr", 12,300 as "₹12k": for places too small for the whole number. */
export function compactINR(n: number): string {
  const v = Math.abs(n);
  return `${n < 0 ? '-' : ''}₹${compactBody(v)}`;
}

// The figure in compactINR without its sign: crores, lakhs, thousands, or the whole rupees under a thousand.
function compactBody(v: number): string {
  const trim = (x: number) => String(Math.round(x * 10) / 10).replace(/\.0$/, '');
  if (v >= 1e7) return `${trim(v / 1e7)}Cr`;
  if (v >= 1e5) return `${trim(v / 1e5)}L`;
  if (v >= 1e3) return `${trim(v / 1e3)}k`;
  return String(Math.round(v));
}

/** "December", from a month key like 2026-12, in the chosen language. */
export function monthName(key: string): string {
  const [y, m] = parts(`${key}-01`);
  return fmt('ml', { month: 'long' }).format(new Date(y, m - 1, 1));
}

/** The month's name, with its year when that is not the year of `today`. */
export const monthIn = (key: string, today: string): string => (key.slice(0, 4) === today.slice(0, 4) ? monthName(key) : monthLabel(key));

/** "Nov", from a month key like 2026-11, in the chosen language. */
export function monthShort(key: string): string {
  const [y, m] = parts(`${key}-01`);
  return fmt('ms', { month: 'short' }).format(new Date(y, m - 1, 1));
}

/** "Mon" ... "Sun" in the chosen language; 0 is Monday. */
export function weekdayShort(i: number): string {
  return fmt('wd', { weekday: 'short' }).format(new Date(2024, 0, 1 + i)); // 1 January 2024 was a Monday
}

/** 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th, 21st: the day of the month in English; in Hindi and Hinglish just the number ("5 को"). */
export function ordinal(n: number): string {
  if (getLang() !== 'en') return String(n);
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}
