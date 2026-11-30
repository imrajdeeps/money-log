import test from 'node:test';
import assert from 'node:assert/strict';
import { axisDays, chartPoints, historyRows, inRange, looksWrong, typedCheck } from '../../src/core/worthHistory.ts';
import { addNetUpdate, editNetUpdate, mergeGoals, netUpdates, removeNetUpdate, restoreNetUpdate } from '../../src/core/goals.ts';
import type { Goals, NetUpdate } from '../../src/core/goals.ts';

const T = '2026-11-27T10:00:00.000Z';
const u = (id: string, d: string, a: number): NetUpdate => ({ id, k: 'n', a, d, x: 0, t: T });
// newest first, as netUpdates gives them: the owner's case, a ₹0 typed by mistake between two real figures
const history = [u('e', '2026-11-26', 570000), u('z', '2026-11-25', 0), u('d', '2026-09-24', 430000), u('c', '2026-07-12', 340000)];

test('a ₹0 between real figures, or a dip or spike that comes straight back, looks wrong; ordinary moves do not', () => {
  assert.equal(looksWrong(0, 430000, 570000), true);
  assert.equal(looksWrong(0, 430000, undefined), true, 'the newest can be a mistake too');
  assert.equal(looksWrong(0, 0, undefined), false, 'nothing to compare with');
  assert.equal(looksWrong(50000, 430000, 570000), true, 'a dip far below both');
  assert.equal(looksWrong(5_000_000, 430000, 570000), true, 'a spike far above both');
  assert.equal(looksWrong(480000, 430000, 570000), false);
  assert.equal(looksWrong(100000, 430000, undefined), false, 'one side only: a real drop is possible');
  assert.equal(looksWrong(-20000, -10000, -30000), false, 'below zero: no guessing');
});

test('the rows say how each update moved from the one before, and flag the mistake', () => {
  const rows = historyRows(history);
  assert.deepEqual(rows.map((r) => r.change), [570000, -430000, 90000, null]);
  assert.deepEqual(rows.map((r) => r.odd), [false, true, false, false]);
  assert.equal(rows[1]!.before?.id, 'd');
});

test('a range keeps the updates of the last 6 or 12 months', () => {
  assert.deepEqual(inRange(history, '6m', '2026-11-27').map((x) => x.id), ['e', 'z', 'd', 'c']);
  assert.deepEqual(inRange(history, '6m', '2027-02-01').map((x) => x.id), ['e', 'z', 'd']);
  assert.deepEqual(inRange(history, '1y', '2027-08-01').map((x) => x.id), ['e', 'z', 'd']);
  assert.equal(inRange(history, 'all', '2030-01-01').length, 4);
});

test('the chart goes across by day and up from ₹0 or the lowest figure to the highest', () => {
  const c = chartPoints(history, 300, 100, 10);
  assert.equal(c.lo, 0);
  assert.equal(c.hi, 570000);
  assert.deepEqual(c.pts.map((p) => p.id), ['c', 'd', 'z', 'e'], 'oldest on the left');
  assert.equal(c.pts[0]!.x, 10);
  assert.equal(c.pts.at(-1)!.x, 290);
  assert.equal(c.pts.at(-1)!.y, 10, 'the highest at the top');
  assert.equal(c.pts[2]!.y, 90, '₹0 at the bottom');
  assert.deepEqual(chartPoints([u('a', '2026-11-01', 100)], 300, 100).pts, [{ x: 150, y: 50, id: 'a' }]);
  assert.deepEqual(chartPoints([], 300, 100).pts, []);
});

test('a typed ₹0, or a figure under half or over double the last one, is asked about first', () => {
  assert.equal(typedCheck(0, 565430), 'zero');
  assert.equal(typedCheck(0, 0), null);
  assert.equal(typedCheck(200000, 565430), 'jump');
  assert.equal(typedCheck(1_200_000, 565430), 'jump');
  assert.equal(typedCheck(600000, 565430), null);
  assert.equal(typedCheck(0, null), null, 'the first figure is never questioned');
});

test('an update can be changed, deleted and brought back, and keeps its id', () => {
  const add = addNetUpdate({}, 0, '2026-11-25', '2026-11-27', T, 'z');
  assert.ok(add.ok);
  const items: Goals = add.items;
  const edited = editNetUpdate(items, 'z', 450000, '2026-11-24', '2026-11-27', '2026-11-27T11:00:00.000Z');
  assert.ok(edited.ok);
  assert.deepEqual(netUpdates(edited.items).map((x) => [x.id, x.a, x.d]), [['z', 450000, '2026-11-24']]);
  assert.equal(editNetUpdate(items, 'z', 1, '2026-12-01', '2026-11-27', T).ok, false, 'not a day in the future');
  assert.equal(editNetUpdate(items, 'nope', 1, '2026-11-01', '2026-11-27', T).ok, false);
  const gone = removeNetUpdate(edited.items, 'z', '2026-11-27T12:00:00.000Z');
  assert.equal(netUpdates(gone).length, 0);
  const back = restoreNetUpdate(gone, 'z', '2026-11-27T12:00:01.000Z');
  assert.deepEqual(netUpdates(back).map((x) => [x.id, x.a]), [['z', 450000]]);
  assert.equal(restoreNetUpdate(back, 'z', T), back, 'nothing to bring back');
});

test('the chart scale uses short amounts', async () => {
  const { compactINR } = await import('../../src/core/worthHistory.ts');
  assert.deepEqual([600000, 12500000, 45000, 800, 0, -250000].map(compactINR), ['₹6L', '₹1.3Cr', '₹45k', '₹800', '₹0', '−₹2.5L']);
});

test('the labels under the chart spread across the updates, and an only-zero first update is not flagged', () => {
  assert.deepEqual(axisDays(history), ['2026-07-12', '2026-08-27', '2026-10-11', '2026-11-26'], '137 days in thirds');
  assert.deepEqual(axisDays([u('a', '2026-11-01', 5)]), ['2026-11-01']);
  assert.deepEqual(axisDays([]), []);
  assert.deepEqual(historyRows([u('b', '2026-11-02', 500000), u('a', '2026-11-01', 0)]).map((r) => r.odd), [false, false]);
});

test('a check-in marks its update, a typed figure says so, and the mark survives a sync', async () => {
  const { snapshotWorth } = await import('../../src/core/worth.ts');
  const { cleanGoals, mergeGoals } = await import('../../src/core/goals.ts');
  const typed = addNetUpdate({}, 100, '2026-11-01', '2026-11-27', T, '22222222-2222-4222-8222-222222222222'); // a real id: the cleaner keeps only those
  assert.ok(typed.ok);
  const both = snapshotWorth(typed.items, 200, '2026-11-27', T);
  assert.deepEqual(netUpdates(both).map((x) => [x.a, x.s]), [[200, 'c'], [100, 't']]);
  const merged = mergeGoals({}, cleanGoals(JSON.parse(JSON.stringify(both)))); // as a sync reads it: through the cleaner
  assert.deepEqual(netUpdates(merged).map((x) => x.s), ['c', 't']);
});

test('an edit, a delete or an Undo from a device whose clock is behind still wins', () => {
  const add = addNetUpdate({}, 0, '2026-11-25', '2026-11-27', '2026-11-27T10:05:00.000Z', 'z'); // saved on a phone 5 minutes fast
  assert.ok(add.ok);
  const edited = editNetUpdate(add.items, 'z', 450000, '2026-11-25', '2026-11-27', '2026-11-27T10:02:00.000Z');
  assert.ok(edited.ok);
  assert.equal(netUpdates(mergeGoals(add.items, edited.items))[0]!.a, 450000);
  const gone = removeNetUpdate(add.items, 'z', '2026-11-27T10:02:00.000Z');
  assert.equal(netUpdates(mergeGoals(add.items, gone)).length, 0);
  assert.equal(netUpdates(mergeGoals(gone, restoreNetUpdate(gone, 'z', '2026-11-27T10:01:00.000Z'))).length, 1);
});

test('a figure the app worked out is never called a typo: salary day is not one; a typed or checked-in one still is', () => {
  const w = (id: string, d: string, a: number, s: 'w' | 'c' | 't'): NetUpdate => ({ ...u(id, d, a), s });
  const salary = (s: 'w' | 'c' | 't') => historyRows([w('c', '2026-12-07', 20000, 'w'), w('b', '2026-12-01', 60000, s), w('a', '2026-11-30', 8000, 'w')]).map((r) => r.odd);
  assert.deepEqual(salary('w'), [false, false, false]);
  assert.deepEqual(salary('c'), [false, true, false]);
  assert.deepEqual(salary('t'), [false, true, false]);
  assert.equal(historyRows([w('b', '2026-12-01', 0, 'w'), w('a', '2026-11-30', 8000, 'w')])[0]!.odd, false, 'a worked-out ₹0 is real');
});

test('Undo of a delete never leaves a worked-out point beside another of the same day', () => {
  const D = '2026-12-05';
  const at = (n: number) => `2026-12-05T1${n}:00:00.000Z`;
  const add = (g: Goals, id: string, s: 'w' | 'c' | 't', a: number, day = D) => { const r = addNetUpdate(g, a, day, D, at(0), id, s); assert.ok(r.ok); return r.items; };
  const live = (g: Goals) => netUpdates(g).map((x) => [x.id, x.s]);
  // deleted, and Plan made a new one: the day has its figure
  const w2 = add(removeNetUpdate(add({}, 'a', 'w', 100), 'a', at(1)), 'b', 'w', 100);
  assert.equal(restoreNetUpdate(w2, 'a', at(2)), w2);
  // a check-in (or a typed figure) coming back replaces the new worked-out one, for other devices too
  for (const s of ['c', 't'] as const) {
    const c = add(removeNetUpdate(add({}, 'a', s, 100), 'a', at(1)), 'b', 'w', 90);
    const back = restoreNetUpdate(c, 'a', at(2));
    assert.deepEqual(live(back), [['a', s]]);
    assert.deepEqual(live(mergeGoals(c, back)), [['a', s]]);
  }
  // a worked-out one beside a later check-in stays deleted; two typed ones on one day are the person's own choice; another day is not touched
  const later = add(removeNetUpdate(add({}, 'a', 'w', 100), 'a', at(1)), 'b', 'c', 90);
  assert.deepEqual(live(restoreNetUpdate(later, 'a', at(2))), [['b', 'c']]);
  const typed = add(removeNetUpdate(add({}, 'a', 't', 100), 'a', at(1)), 'b', 'c', 90);
  assert.equal(live(restoreNetUpdate(typed, 'a', at(2))).length, 2);
  const other = add(removeNetUpdate(add({}, 'a', 'w', 100), 'a', at(1)), 'b', 'w', 90, '2026-12-04');
  assert.deepEqual(live(restoreNetUpdate(other, 'a', at(2))), [['a', 'w'], ['b', 'w']]);
});

test('the history makes room before it is full: old worked-out points go, never a figure given nor the last one of a month', async () => {
  const { recordWorked, snapshotWorth } = await import('../../src/core/worth.ts');
  const { MAX_NET_UPDATES, cleanGoals } = await import('../../src/core/goals.ts');
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  let g: Goals = {};
  let given = 0;
  let most = 0;
  const lastOf = new Map<string, string>(); // each month's last day used
  const START = Date.UTC(2026, 11, 1);
  for (let i = 0; i < 365 * 12; i++) { // twelve years, used every day, a check-in on the 1st
    const d = day(START + i * 86_400_000);
    const now = `${d}T10:00:00.000Z`;
    const before = g;
    g = d.endsWith('-01') ? snapshotWorth(g, 1000 + i, d, now) : recordWorked(g, 1000 + i, d, now);
    assert.notEqual(g, before, `kept on ${d}`);
    if (d.endsWith('-01')) given++;
    lastOf.set(d.slice(0, 7), d);
    most = Math.max(most, netUpdates(g).length);
  }
  const ups = netUpdates(g);
  assert.ok(most <= MAX_NET_UPDATES - 40, `never near the cap (${most})`);
  assert.equal(ups.filter((x) => x.s === 'c').length, given, 'every check-in is still there');
  const days = new Set(ups.map((x) => x.d));
  for (const d of lastOf.values()) assert.ok(days.has(d), `the last figure of ${d.slice(0, 7)}`);
  const recent = ups.filter((x) => x.d >= '2038-10-01');
  assert.ok(recent.length >= 8, 'this month and the last are whole');
  // what goes is marked as removed, so other devices drop it too
  const gone = Object.values(g).filter((x) => x.k === 'n' && x.x === 1);
  assert.ok(gone.length > 0 && gone.every((x) => x.k === 'n' && x.s === 'w'));
  // only figures given: nothing may go, and at the cap a new one is refused with a reason
  const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  let typed: Goals = {};
  for (let i = 1; i <= MAX_NET_UPDATES - 1; i++) typed[uid(i)] = { id: uid(i), k: 'n', a: i, d: day(START - i * 86_400_000), x: 0, t: T, s: 't' };
  const one = addNetUpdate(typed, 1, '2026-12-01', '2026-12-01', T, uid(900));
  assert.ok(one.ok);
  assert.equal(netUpdates(one.items).length, MAX_NET_UPDATES);
  assert.equal(addNetUpdate(one.items, 1, '2026-12-01', '2026-12-01', T, uid(901)).ok, false);
  assert.equal(netUpdates(cleanGoals(JSON.parse(JSON.stringify(one.items)))).length, MAX_NET_UPDATES);
  // below the mark nothing is touched
  typed = Object.fromEntries(Object.entries(one.items).slice(0, 100));
  const few = addNetUpdate(typed, 1, '2026-12-01', '2026-12-01', T, uid(902));
  assert.ok(few.ok && Object.values(few.items).every((x) => x.x === 0));
});

test('room is made only from 360 updates on, oldest worked-out points first, and never from this month or the last', () => {
  const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const day = (n: number) => new Date(Date.UTC(2026, 11, 15) - n * 86_400_000).toISOString().slice(0, 10);
  const worked = (count: number, of: (i: number) => string): Goals =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [uid(i), { id: uid(i), k: 'n', a: i, d: of(i), x: 0, t: T, s: 'w' } satisfies NetUpdate]));
  const add = (g: Goals) => { const r = addNetUpdate(g, 1, '2026-12-15', '2026-12-15', T, uid(999), 'w'); assert.ok(r.ok); return r.items; };
  const removed = (g: Goals) => Object.values(g).filter((x): x is NetUpdate => x.k === 'n' && x.x === 1).map((x) => x.d).sort();
  // one a day, back from yesterday
  assert.deepEqual(removed(add(worked(359, (i) => day(i + 1)))), [], '359: nothing goes');
  const gone = removed(add(worked(360, (i) => day(i + 1))));
  assert.equal(gone.length, 40, '360: down to 320');
  assert.equal(gone[0], day(360), 'the oldest first');
  assert.ok(gone.every((d) => d < '2026-02-12'), `only the oldest (${gone.at(-1)})`);
  assert.ok(gone.every((d) => new Date(Date.parse(d) + 86_400_000).toISOString().slice(0, 7) === d.slice(0, 7)), 'no month lost its last figure');
  // all of them within this month and the last (several devices, many a day): left alone
  assert.deepEqual(removed(add(worked(380, (i) => day(1 + (i % 44))))), []);
});

test('a worked-out point changed by hand is the person\'s figure: flagged like one, brought back by Undo, kept, and never overwritten', async () => {
  const { recordWorked } = await import('../../src/core/worth.ts');
  const D = '2026-12-05';
  const base = recordWorked(recordWorked({}, 430000, '2026-11-20', T), 570000, D, T);
  const id = netUpdates(base)[0]!.id;
  const edited = editNetUpdate(base, id, 0, D, D, T);
  assert.ok(edited.ok);
  assert.equal(netUpdates(edited.items)[0]!.s, 't');
  assert.equal(historyRows(netUpdates(edited.items))[0]!.odd, true, 'a ₹0 typed by mistake is asked about');
  assert.equal(recordWorked(edited.items, 570000, D, T), edited.items, 'Plan, opened that day, leaves it');
  assert.deepEqual(netUpdates(recordWorked(edited.items, 575000, '2026-12-06', T)).map((x) => [x.d, x.a]), [['2026-12-06', 575000], [D, 0], ['2026-11-20', 430000]], 'and the next day comes beside it');
  // deleted, a new one made, then Undo: the person's figure is back, alone
  const gone = recordWorked(removeNetUpdate(edited.items, id, T), 570000, D, T);
  assert.deepEqual(netUpdates(restoreNetUpdate(gone, id, T)).map((x) => [x.d, x.a, x.s]), [[D, 0, 't'], ['2026-11-20', 430000, 'w']]);
  // saved without a change it stays worked out, and goes on following the figure; a new day alone is a change
  const same = editNetUpdate(base, id, 570000, D, D, T);
  assert.ok(same.ok);
  assert.equal(netUpdates(same.items)[0]!.s, 'w');
  assert.equal(netUpdates(recordWorked(same.items, 565000, D, T))[0]!.a, 565000);
  const dated = editNetUpdate(base, id, 570000, '2026-12-04', D, T);
  assert.ok(dated.ok);
  assert.deepEqual(netUpdates(dated.items).map((x) => [x.d, x.s])[0], ['2026-12-04', 't']);
  // a check-in or a typed figure changed by hand stays what it was
  for (const s of ['c', 't'] as const) {
    const one = addNetUpdate({}, 1, D, D, T, 'z', s);
    assert.ok(one.ok);
    const e = editNetUpdate(one.items, 'z', 2, D, D, T);
    assert.ok(e.ok);
    assert.equal(netUpdates(e.items)[0]!.s, s);
  }
});
