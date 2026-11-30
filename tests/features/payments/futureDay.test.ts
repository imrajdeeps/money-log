import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayProblem, latestDay, readBasics, repeatPart } from '../../../src/features/payments/formChecks.ts';
import { upcomingNote } from '../../../src/features/payments/quickLog.ts';
import { lastMonthWith, makeEntry, summarizeMonth, untilDay } from '../../../src/core/logic.ts';
import type { Entry } from '../../../src/core/logic.ts';
import { groupsNet } from '../../../src/core/worth.ts';
import { groupBalances } from '../../../src/core/groups.ts';

const TODAY = '2026-11-30';
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(1);
const RAVI = U(2);
const G = U(3);
let n = 10;
const pay = (date: string, amount = 100, extra: Partial<Entry> = {}): Entry =>
  ({ ...makeEntry({ amount, category: 'Groceries', method: 'UPI', note: '', date }, '2026-11-30T10:00:00.000Z', U(++n)), owner_id: ME, ...extra });

test('an expense can be for a later day, up to a year from today; money received cannot', () => {
  assert.deepEqual(readBasics('500', 'Rent', '2026-12-15', TODAY, 'out'), { amt: 500, date: '2026-12-15' });
  assert.deepEqual(readBasics('500', 'Rent', '2027-11-30', TODAY, 'out'), { amt: 500, date: '2027-11-30' });
  assert.ok('problem' in readBasics('500', 'Rent', '2027-12-01', TODAY, 'out'));
  assert.ok('problem' in readBasics('500', 'Salary', '2026-12-01', TODAY, 'in'));
  assert.deepEqual(readBasics('500', 'Salary', null, TODAY, 'in'), { amt: 500, date: TODAY }, 'no date is today');
  assert.deepEqual(readBasics('500', 'Rent', '2026-11-01', TODAY, 'out'), { amt: 500, date: '2026-11-01' }, 'an earlier day, as before');
});

test('the latest day: today for money received, a year on for an expense (29 February has no next year)', () => {
  assert.equal(latestDay(TODAY, 'in'), TODAY);
  assert.equal(latestDay(TODAY, 'out'), '2027-11-30');
  assert.equal(latestDay('2028-02-29', 'out'), '2029-02-28');
  assert.equal(dayProblem('2026-12-15', TODAY, 'out'), null);
  assert.equal(dayProblem('2026-02-30', TODAY, 'out'), 'Pick a valid date.');
  assert.equal(dayProblem('', TODAY, 'out'), 'Pick a valid date.');
  assert.equal(dayProblem('2026-12-01', TODAY, 'in'), 'Money received cannot be dated in the future.');
});

test('a private repeat can start in a later month; a shared one is stopped before anything is saved', () => {
  const o = { repeat: true, groupId: '', category: 'Rent', amt: 500, date: '2026-12-15', today: TODAY, method: null, note: '' };
  assert.deepEqual(repeatPart(o), { recur: { category: 'Rent', amount: 500, day: 15, method: null, note: '' } });
  assert.ok('problem' in repeatPart({ ...o, groupId: G }));
  assert.deepEqual(repeatPart({ ...o, groupId: G, repeat: false }), { recur: null }, 'without the repeat a shared expense can be for any later day');
  assert.deepEqual(repeatPart({ ...o, groupId: G, date: '2026-12-28', today: '2026-12-02' }), { recur: null }, 'a later day this month is fine');
});

test('the form says what a later day means, and nothing for today or before', () => {
  assert.equal(upcomingNote(null, TODAY, false), null);
  assert.equal(upcomingNote(TODAY, TODAY, false), null);
  assert.equal(upcomingNote('2026-11-29', TODAY, false), null);
  assert.equal(upcomingNote('2026-12-15', TODAY, false), 'Upcoming: it counts in December 2026 from now on.');
  assert.equal(upcomingNote('2026-12-15', TODAY, true), 'Upcoming: it counts in December 2026, and in what the group owes, from now on.');
});

test('it counts in its own month\'s budget at once, and that month can be opened', () => {
  const list = [pay('2026-11-20', 300), pay('2026-12-15', 500)];
  assert.equal(summarizeMonth(list, null, '2026-11').totalSpent, 300);
  assert.equal(summarizeMonth(list, null, '2026-12').totalSpent, 500);
  assert.equal(lastMonthWith(list, '2026-11'), '2026-12');
  assert.equal(lastMonthWith([list[0]!], '2026-11'), '2026-11');
  assert.equal(lastMonthWith([pay('2027-03-01', 1, { deleted_at: '2026-11-30T10:00:00.000Z' })], '2026-11'), '2026-11', 'a deleted one does not count');
  assert.equal(lastMonthWith([], '2026-11'), '2026-11');
  assert.deepEqual(untilDay(list, TODAY), [list[0]]);
  assert.deepEqual(untilDay([pay(TODAY)], TODAY).length, 1, 'today has happened');
});

test('a shared one counts in the group\'s balances at once, and in net worth only from its day', () => {
  const later = pay('2026-12-15', 1000, { group_id: G, paid_by: ME, shares: { [ME]: 600, [RAVI]: 400 } });
  assert.equal(groupBalances(G, [later], [])[ME], 40000, 'what the group owes');
  assert.equal(groupsNet([{ id: G }], [later], [], ME, TODAY), 0);
  assert.equal(groupsNet([{ id: G }], [later], [], ME, '2026-12-14'), 0);
  assert.equal(groupsNet([{ id: G }], [later], [], ME, '2026-12-15'), 400);
  const past = pay('2026-11-10', 200, { group_id: G, paid_by: RAVI, shares: { [ME]: 100, [RAVI]: 100 } });
  assert.equal(groupsNet([{ id: G }], [past, later], [], ME, TODAY), -100);
  assert.equal(groupsNet([{ id: G }], [past, later], [], null, TODAY), 0);
});
