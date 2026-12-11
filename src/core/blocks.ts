// Pure helpers for the plan blocks beyond the budget (Release 2): the due list, the calendar file and the net worth
// and goals snapshot. No DOM, no storage, no network, so the browser and the Node test runner share this file.
import { fmtINR, isValidDate, laterThan, parseTs } from './logic.ts';
import { tr } from './i18n.ts';

const MAX_AMOUNT = 1e9;

// ---------------------------------------------------------------- due list
export type DueKind = 'oneoff' | 'todo';
export interface DueItem {
  k: string; // stable key, so a Done mark survives re-importing the same item
  kind: DueKind;
  title: string;
  due: string | null; // YYYY-MM-DD, or null when the to-do has no date
  amount: number | null; // rupees, one-off payments only
  done: boolean; // the status in the spreadsheet at import time
}
export interface DueData { v: 1; items: DueItem[] }
export interface DueBlock extends DueData { importedAt: string; dirty: 0 | 1 }
export interface DueSummary { oneoffs: number; todos: number; undated: number }


const MAX_DUE = 200;
const MAX_TITLE = 120;

const goodAmount = (a: unknown): boolean => typeof a === 'number' && Number.isFinite(a) && a > 0 && a < MAX_AMOUNT;

// One item of a due list from outside: the item, or null when anything about it is wrong or its key was seen before.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cleanDueRow(i: any, seen: ReadonlySet<string>): DueItem | null {
  if (!i || typeof i.k !== 'string' || !i.k || i.k.length > 400 || seen.has(i.k)) return null;
  if (i.kind !== 'oneoff' && i.kind !== 'todo') return null;
  if (typeof i.title !== 'string' || !i.title || i.title.length > MAX_TITLE) return null;
  if (i.due !== null && !isValidDate(i.due)) return null;
  if (i.amount !== null && !goodAmount(i.amount)) return null;
  return { k: i.k, kind: i.kind, title: i.title, due: i.due, amount: i.amount, done: i.done === true };
}

// Validate a due list that comes from the server or a backup (already parsed JSON). One bad item refuses the whole list.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function cleanDue(p: any): DueData | null {
  if (!p || typeof p !== 'object' || p.v !== 1 || !Array.isArray(p.items) || p.items.length > MAX_DUE) return null;
  const items: DueItem[] = [];
  const seen = new Set<string>();
  for (const i of p.items) {
    const row = cleanDueRow(i, seen);
    if (!row) return null;
    seen.add(row.k);
    items.push(row);
  }
  return { v: 1, items };
}

// The marks made in the app on items of the due list: Done, and Removed (x = 1, the swipe-to-delete). Per key, the latest
// change wins, on every phone alike. A mark made after the list was imported wins over the spreadsheet; importing the list
// again brings back what was removed, like everything else the import replaces.
export type DoneMap = Record<string, { d: 0 | 1; t: string; x?: 1 }>;

export function setDone(map: DoneMap, key: string, done: boolean, nowIso: string): DoneMap {
  const prev = map[key];
  return { ...map, [key]: { d: done ? 1 : 0, t: prev ? laterThan(prev.t, nowIso) : nowIso } };
}

// Removes an item from the list (Done stays as it was, in case the item comes back with a new import).
export function removeDue(map: DoneMap, key: string, nowIso: string): DoneMap {
  const prev = map[key];
  return { ...map, [key]: { d: prev?.d ?? 0, t: prev ? laterThan(prev.t, nowIso) : nowIso, x: 1 } };
}

export function mergeDone(local: DoneMap, remote: DoneMap): DoneMap {
  const out: DoneMap = { ...remote };
  for (const [k, v] of Object.entries(local)) {
    const r = out[k];
    if (!r || parseTs(v.t) >= parseTs(r.t)) out[k] = v;
  }
  return out;
}

export const sameDone = (a: DoneMap, b: DoneMap): boolean => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => b[k] && b[k].d === a[k]!.d && b[k].t === a[k]!.t && (b[k].x ?? 0) === (a[k]!.x ?? 0));
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function cleanDoneMap(p: any): DoneMap {
  const out: DoneMap = {};
  if (!p || typeof p !== 'object') return out;
  for (const [k, v] of Object.entries(p as Record<string, any>)) { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (k.length > 400 || !v || (v.d !== 0 && v.d !== 1) || !Number.isFinite(parseTs(v.t))) continue;
    out[k] = v.x === 1 ? { d: v.d, t: v.t, x: 1 } : { d: v.d, t: v.t };
    if (Object.keys(out).length >= 1000) break;
  }
  return out;
}

// Keep only the marks for items that are still in the list, so the map does not grow for ever.
export function pruneDone(map: DoneMap, items: DueItem[]): DoneMap {
  const keep = new Set(items.map((i) => i.k));
  return Object.fromEntries(Object.entries(map).filter(([k]) => keep.has(k)));
}

// A mark made in the app after the list was imported wins; otherwise the spreadsheet's status stands.
export function isDone(item: DueItem, map: DoneMap, importedAt: string): boolean {
  const m = map[item.k];
  return m && parseTs(m.t) > parseTs(importedAt) ? m.d === 1 : item.done;
}

// Removed in the app after the list was imported.
export function isRemoved(item: DueItem, map: DoneMap, importedAt: string): boolean {
  const m = map[item.k];
  return m?.x === 1 && parseTs(m.t) > parseTs(importedAt);
}

export type DueState = 'overdue' | 'today' | 'soon' | 'later' | 'nodate' | 'done';
export interface DueView extends DueItem { isDone: boolean; state: DueState; days: number | null }

export function daysBetween(fromIso: string, toIso: string): number {
  const t = (s: string) => { const [y = 0, m = 1, d = 1] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(toIso) - t(fromIso)) / 86400000);
}

const RANK: Record<DueState, number> = { overdue: 0, today: 1, soon: 2, later: 3, nodate: 4, done: 5 };

function dueState(done: boolean, days: number | null, soonDays: number): DueState {
  if (done) return 'done';
  if (days === null) return 'nodate';
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  return days <= soonDays ? 'soon' : 'later';
}

const byUrgency = (a: DueView, b: DueView): number =>
  RANK[a.state] - RANK[b.state] || (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.title.localeCompare(b.title);

// Overdue first (oldest first), then by date; undated items after dated ones; finished items last.
export function classifyDue(items: DueItem[], map: DoneMap, importedAt: string, todayIso: string, soonDays = 14): DueView[] {
  const views = items.filter((i) => !isRemoved(i, map, importedAt)).map((i): DueView => {
    const done = isDone(i, map, importedAt);
    const days = i.due ? daysBetween(todayIso, i.due) : null;
    return { ...i, isDone: done, state: dueState(done, days, soonDays), days };
  });
  return views.sort(byUrgency);
}

export function dueRelative(days: number | null): string {
  if (days === null) return tr('no date');
  if (days === 0) return tr('today');
  if (days === 1) return tr('tomorrow');
  if (days === -1) return tr('yesterday');
  return days > 0 ? tr('in {0} days', days) : tr('{0} days ago', -days);
}

// ---------------------------------------------------------------- calendar file (.ics)
export interface AlertPrefs { daysBefore: number; hour: number }
export const DEFAULT_ALERT: AlertPrefs = { daysBefore: 2, hour: 9 };

export function cleanAlert(p: unknown): AlertPrefs {
  const o = (p && typeof p === 'object' ? p : {}) as Partial<AlertPrefs>;
  const d = Number.isInteger(o.daysBefore) && o.daysBefore! >= 0 && o.daysBefore! <= 30 ? o.daysBefore! : DEFAULT_ALERT.daysBefore;
  const h = Number.isInteger(o.hour) && o.hour! >= 0 && o.hour! <= 23 ? o.hour! : DEFAULT_ALERT.hour;
  return { daysBefore: d, hour: h };
}

// The alert is set relative to the start of the due date (midnight, local time): "2 days before at 9:00" is 39 hours
// before it. An alert on the day itself (0 days before) lands after the start, which iCalendar allows.
export function alertTrigger(p: AlertPrefs): string {
  const hoursBefore = p.daysBefore * 24 - p.hour;
  if (hoursBefore === 0) return 'PT0S';
  const n = Math.abs(hoursBefore);
  const days = Math.floor(n / 24);
  const rem = n % 24;
  const sign = hoursBefore < 0 ? '' : '-';
  const d = days ? days + 'D' : '';
  const h = rem ? 'T' + rem + 'H' : '';
  return `${sign}P${d}${h}`;
}

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\n|\r/g, '\\n');
const icsDate = (iso: string) => iso.replace(/-/g, '');

// Lines longer than 75 bytes must be folded: CRLF plus one space. Never split a multi-byte character.
function fold(line: string): string[] {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l));
}

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** The calendar event's identity: it depends only on the item (its key and title), so opening the file again updates the same event. */
export const icsUid = (item: { k: string; title: string }): string => `${hash(item.k)}${hash(item.k + item.title)}@money-log`;

/** An event this phone put in the calendar earlier, as much of it as is needed to take it out again. */
export interface SentEvent { uid: string; k: string; title: string; due: string; amount: number | null }

const nextDay = (iso: string): string => {
  const next = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)) + 1));
  return `${next.getUTCFullYear()}${String(next.getUTCMonth() + 1).padStart(2, '0')}${String(next.getUTCDate()).padStart(2, '0')}`;
};

// One all-day event per dated, unfinished item, each with a display alert. The UID depends only on the item, so
// opening the file again updates the same events instead of adding copies. `cancels` are events put in the calendar by an
// earlier file whose item has since been finished, removed or renamed: they are written as CANCELLED, with a later SEQUENCE,
// so the calendar app takes them out when the file is opened.
export function buildIcs(items: DueView[], prefs: AlertPrefs, nowIso: string, cancels: readonly SentEvent[] = []): string {
  const stampUtc = nowIso.replace(/[-:]/g, '').replace(/\.\d+/, '').slice(0, 15) + 'Z';
  const lines: string[] = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hisaab//Due list//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const i of items) {
    if (!i.due || i.isDone) continue;
    const nextIso = nextDay(i.due);
    const what = i.kind === 'oneoff' ? tr('One-off payment') : tr('To-do');
    const summary = i.amount ? `${i.title} (${fmtINR(i.amount)})` : i.title;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${icsUid(i)}`,
      `DTSTAMP:${stampUtc}`,
      `DTSTART;VALUE=DATE:${icsDate(i.due)}`,
      `DTEND;VALUE=DATE:${nextIso}`,
      `SUMMARY:${icsText(summary)}`,
      `DESCRIPTION:${icsText(tr('{0} from your Hisaab plan.', what))}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${icsText(summary)}`,
      `TRIGGER:${alertTrigger(prefs)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  for (const c of cancels) {
    const summary = c.amount ? `${c.title} (${fmtINR(c.amount)})` : c.title;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${c.uid}`,
      `DTSTAMP:${stampUtc}`,
      'SEQUENCE:1',
      `DTSTART;VALUE=DATE:${icsDate(c.due)}`,
      `DTEND;VALUE=DATE:${nextDay(c.due)}`,
      `SUMMARY:${icsText(summary)}`,
      'STATUS:CANCELLED',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.flatMap(fold).join('\r\n') + '\r\n';
}
