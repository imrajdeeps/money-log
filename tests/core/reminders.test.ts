import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MORNING, REMINDER_DAYS, REMINDER_KINDS, plannedReminders, reminderId, repeatsAhead } from '../../src/core/reminders.ts';
import type { ReminderInput, ReminderKind } from '../../src/core/reminders.ts';
import * as reminderSettings from '../../src/core/reminders.ts';
import type { DueItem } from '../../src/core/blocks.ts';
import type { RecurItem } from '../../src/core/recurring.ts';

const TODAY = '2026-12-14';
const base = (o: Partial<ReminderInput> = {}): ReminderInput => ({
  today: TODAY, now: '08:00', dailyTime: '21:30', loggedToday: false, kinds: new Set<ReminderKind>(REMINDER_KINDS), amounts: false,
  dueItems: [], bills: [], repeats: [], ...o,
});
const only = (...k: ReminderKind[]) => new Set<ReminderKind>(k);
const item = (o: Partial<DueItem>): DueItem => ({ k: 'd1', kind: 'payment', title: 'Insurance', due: '2026-12-17', amount: 4000, done: false, ...o } as DueItem);
const repeat = (o: Partial<RecurItem>): RecurItem => ({ id: 'r1', c: 'Rent', a: 15000, d: 16, m: null, n: '', x: 0, t: '2026-11-01T00:00:00Z', l: '2026-11', ...o });

test('the daily nudge comes on each of the next days at the chosen time, then one asks to open the app', () => {
  const r = plannedReminders(base({ kinds: only('daily') }));
  assert.equal(r.length, REMINDER_DAYS + 1);
  assert.deepEqual(r.slice(0, REMINDER_DAYS).map((x) => x.day), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  assert.ok(r.slice(0, REMINDER_DAYS).every((x) => x.time === '21:30' && x.open.to === 'add'));
  const last = r[r.length - 1];
  assert.equal(last.day, '2026-12-21');
  assert.equal(last.title, 'Open Hisaab to keep reminders coming');
});

test('no daily nudge today once something was logged today, nor once its time has gone', () => {
  assert.equal(plannedReminders(base({ kinds: only('daily'), loggedToday: true }))[0].day, '2026-12-15');
  assert.equal(plannedReminders(base({ kinds: only('daily'), now: '22:00' }))[0].day, '2026-12-15');
  assert.equal(plannedReminders(base({ kinds: only('daily'), now: '21:30' }))[0].day, '2026-12-15', 'at the very minute it is too late to set');
});

test('every kind off: nothing at all, not even the last reminder', () => {
  assert.deepEqual(plannedReminders(base({ kinds: only() })), []);
});

test('a card bill: 3 days before and on the day, in the morning; a paid bill is not reminded', () => {
  const bills = [{ cardId: 'c1', name: 'Blue card', due: '2026-12-18', left: 12400 }, { cardId: 'c2', name: 'Green card', due: '2026-12-18', left: 0 }];
  const r = plannedReminders(base({ kinds: only('bills'), bills })).filter((x) => x.open.to === 'card');
  assert.deepEqual(r.map((x) => [x.day, x.time, x.title]), [['2026-12-15', MORNING, 'Blue card bill is due in 3 days'], ['2026-12-18', MORNING, 'Blue card bill is due today']]);
  assert.deepEqual(r[0].open, { to: 'card', id: 'c1' });
});

test('amounts off (the default): no amount anywhere in the words; on: the amount and the day', () => {
  const input = { kinds: only('bills', 'due', 'repeats'), bills: [{ cardId: 'c1', name: 'Blue card', due: '2026-12-18', left: 12400 }], dueItems: [item({})], repeats: [{ id: 'r1', name: 'Rent', date: '2026-12-16', amount: 15000 }] };
  const hidden = plannedReminders(base(input));
  assert.ok(hidden.every((x) => !/₹|\d,\d{3}/.test(`${x.title} ${x.body}`)), 'nothing that looks like an amount');
  const shown = plannedReminders(base({ ...input, amounts: true }));
  assert.ok(shown.some((x) => x.body.includes('₹12,400')));
  assert.ok(shown.some((x) => x.body.includes('₹15,000')));
});

test('a due item: done, undated or already past is left out; one due inside 3 days gets only the reminders still ahead', () => {
  const r = plannedReminders(base({ kinds: only('due'), dueItems: [item({ k: 'a', due: '2026-12-15' }), item({ k: 'b', done: true }), item({ k: 'c', due: null }), item({ k: 'd', due: '2026-12-10' })] }));
  const due = r.filter((x) => x.open.to === 'plan');
  assert.deepEqual(due.map((x) => x.day), ['2026-12-15'], 'its 3-days-before day (the 12th) has gone');
  assert.equal(due[0].title, 'Insurance is due today');
});

test('a morning reminder for today is left out once 10:00 has gone', () => {
  const r = plannedReminders(base({ kinds: only('due'), now: '10:30', dueItems: [item({ due: TODAY })] }));
  assert.equal(r.filter((x) => x.open.to === 'plan').length, 0);
});

test('reminders come oldest first, each with its own id, and the same reminder keeps its id', () => {
  const input = base({ bills: [{ cardId: 'c1', name: 'Blue card', due: '2026-12-18', left: 1 }], dueItems: [item({})] });
  const r = plannedReminders(input);
  const keys = r.map((x) => `${x.day} ${x.time}`);
  assert.deepEqual(keys, [...keys].sort((a, b) => a.localeCompare(b)));
  assert.equal(new Set(r.map((x) => x.id)).size, r.length);
  assert.deepEqual(plannedReminders(input).map((x) => x.id), r.map((x) => x.id));
  assert.ok(r.every((x) => Number.isInteger(x.id) && x.id > 0 && x.id < 2 ** 31));
});

test('reminderId: stable, positive, 31 bits', () => {
  assert.equal(reminderId('daily:2026-12-14'), reminderId('daily:2026-12-14'));
  assert.notEqual(reminderId('daily:2026-12-14'), reminderId('daily:2026-12-15'));
  for (const k of ['', 'a', 'keep-coming', 'x'.repeat(500)]) { const id = reminderId(k); assert.ok(id > 0 && id < 2 ** 31); }
});

test('repeatsAhead: a repeat still to log on a day in the next week, this month or next; logged, ended or later ones left out', () => {
  const late = '2026-12-28';
  const items = [
    repeat({ id: 'a', d: 16 }), // this month, the 16th
    repeat({ id: 'b', d: 16, l: '2026-12' }), // already logged this month
    repeat({ id: 'c', d: 25, x: 1 }), // ended
    repeat({ id: 'd', d: 2 }), // the 2nd: gone this month, and next month's is too far
  ];
  assert.deepEqual(repeatsAhead(items, TODAY).map((r) => [r.id, r.date]), [['a', '2026-12-16']]);
  // late in the month: next month's 2nd is inside the week
  assert.deepEqual(repeatsAhead([repeat({ id: 'd', d: 2 })], late).map((r) => r.date), ['2027-01-02']);
  // a 31st falls on the last day of a shorter month
  assert.deepEqual(repeatsAhead([repeat({ id: 'e', d: 31, l: '2027-01' })], '2027-02-25').map((r) => r.date), ['2027-02-28']);
});

test('a repeat is reminded on its day, in the morning, and opens the repeats', () => {
  const r = plannedReminders(base({ kinds: only('repeats'), repeats: [{ id: 'r1', name: 'Rent', date: '2026-12-16', amount: 15000 }] }));
  assert.deepEqual(r[0], { ...r[0], day: '2026-12-16', time: MORNING, title: 'Rent is due to log today', open: { to: 'settings', part: 'recurring' } });
});

test('cleanReminderPrefs: off by default, unknown kinds and bad times dropped', () => {
  const { cleanReminderPrefs, kindsOn } = reminderSettings;
  assert.deepEqual(cleanReminderPrefs(null, '21:30'), { on: false, off: [], time: '21:30', amounts: false });
  assert.deepEqual(cleanReminderPrefs({ on: true, off: ['bills', 'nope', 'bills'], time: '25:00', amounts: 'yes' }, '21:30'), { on: true, off: ['bills'], time: '21:30', amounts: false });
  assert.deepEqual(cleanReminderPrefs({ on: true, off: [], time: '07:05', amounts: true }, '21:30'), { on: true, off: [], time: '07:05', amounts: true });
  assert.deepEqual([...kindsOn(cleanReminderPrefs({ off: ['daily', 'repeats'] }, '21:30'))], ['bills', 'due']);
});

test('readTarget: only the pages a reminder can open', () => {
  const { readTarget } = reminderSettings;
  assert.deepEqual(readTarget({ to: 'add' }), { to: 'add' });
  assert.deepEqual(readTarget({ to: 'card', id: 'c1' }), { to: 'card', id: 'c1' });
  assert.deepEqual(readTarget({ to: 'plan', part: 'due' }), { to: 'plan', part: 'due' });
  assert.deepEqual(readTarget({ to: 'settings', part: 'recurring' }), { to: 'settings', part: 'recurring' });
  for (const bad of [null, 'add', 1, {}, { to: 'card' }, { to: 'card', id: '' }, { to: 'plan', part: 'x' }, { to: 'settings', part: 'toString' }, { to: 'elsewhere' }]) assert.equal(readTarget(bad), null);
});
