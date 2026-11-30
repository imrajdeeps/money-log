import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanShareSwitches, countFrom, countsByDefault, countsShare, fromChoice, keptKey, leftKey, leftOut, leftOutText, monthStart, shareEntries, shareFix, shareFrom, staleShares, staleText, moreText, twinText, withCounted, withoutCounted } from '../../src/core/groupShares.ts';
import type { LeftOut, LeftOutInput, ShareSwitches, StaleShare } from '../../src/core/groupShares.ts';
import { shortDate } from '../../src/core/format.ts';
import { editEntry, restoreEntry } from '../../src/core/logic.ts';
import { budgetEntries, makeEntry } from '../../src/core/logic.ts';
import type { Entry } from '../../src/core/logic.ts';

const ME = '00000000-0000-4000-8000-0000000000a1';
const PRIYA = '00000000-0000-4000-8000-0000000000b2';
const FLAT = '00000000-0000-4000-8000-0000000000c1';
const TRIP = '00000000-0000-4000-8000-0000000000c2';
const groups = [{ id: FLAT, kind: 'flatmates' as const }, { id: TRIP, kind: 'trip' as const }];

const shared = (id: string, owner: string, group: string, amount: number, shares: Record<string, number>, over: Partial<Entry> = {}): Entry =>
  ({ ...makeEntry({ amount, category: 'Rent', date: '2026-11-05', method: null, note: '' }, '2026-11-05T10:00:00.000Z'), id, owner_id: owner, group_id: group, paid_by: owner, shares, ...over });

const FROM = '2026-11-01'; // the day counting began on this phone

test('flatmates and couples count by default; family and trips do not; the person\'s own choice wins, from the day it was made', () => {
  assert.equal(countsByDefault('flatmates'), true);
  assert.equal(countsByDefault('couple'), true);
  assert.equal(countsByDefault('family'), false);
  assert.equal(countsByDefault('trip'), false);
  assert.equal(shareFrom(groups[0]!, {}, FROM), FROM);
  assert.equal(shareFrom(groups[1]!, {}, FROM), null);
  assert.equal(shareFrom(groups[0]!, { [FLAT]: { on: false, from: '2026-11-10' } }, FROM), null);
  assert.equal(shareFrom(groups[1]!, { [TRIP]: { on: true, from: '2026-11-10' } }, FROM), '2026-11-10');
  assert.equal(countsShare(groups[0]!, {}, FROM), true);
});

test('a friend\'s expense in a group that counts becomes your share, as a private payment of your own', () => {
  const rent = shared('e1', PRIYA, FLAT, 9000, { [ME]: 3000, [PRIYA]: 6000 });
  const out = shareEntries([rent], [], groups, {}, ME, FROM);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0]!.id, out[0]!.owner_id, out[0]!.group_id, out[0]!.amount, out[0]!.share_of, out[0]!.category], ['share:e1', ME, null, 3000, 'e1', 'Rent']);
  // and the one budget rule takes it from there, at that amount
  assert.equal(budgetEntries(out, ME)[0]!.amount, 3000);
});

test('counting starts on a day: an earlier expense, in any past month, never changes by itself', () => {
  const old = shared('e0', PRIYA, FLAT, 9000, { [ME]: 3000, [PRIYA]: 6000 }, { entry_date: '2026-10-05' });
  const sameDay = shared('e1', PRIYA, FLAT, 100, { [ME]: 50, [PRIYA]: 50 }, { entry_date: '2026-11-01' });
  const later = shared('e2', PRIYA, FLAT, 100, { [ME]: 50, [PRIYA]: 50 }, { entry_date: '2026-11-20' });
  assert.deepEqual(shareEntries([old, sameDay, later], [], groups, {}, ME, FROM).map((e) => e.share_of), ['e1', 'e2']);
  // a person who switches a group on today counts from today, not from the start of time
  const tripBill = shared('e3', PRIYA, TRIP, 500, { [ME]: 250, [PRIYA]: 250 }, { entry_date: '2026-11-05' });
  assert.deepEqual(shareEntries([tripBill], [], groups, { [TRIP]: { on: true, from: '2026-11-10' } }, ME, FROM), []);
  assert.equal(shareEntries([tripBill], [], groups, { [TRIP]: { on: true, from: '2026-11-05' } }, ME, FROM).length, 1);
});

test('what must NOT count: your own expense, a group that is off, a deleted one, an expense you owe nothing on', () => {
  const mine = shared('e1', ME, FLAT, 9000, { [ME]: 3000, [PRIYA]: 6000 });
  const trip = shared('e2', PRIYA, TRIP, 500, { [ME]: 250, [PRIYA]: 250 });
  const gone = shared('e3', PRIYA, FLAT, 100, { [ME]: 50, [PRIYA]: 50 }, { deleted_at: '2026-11-06T10:00:00.000Z' });
  const none = shared('e4', PRIYA, FLAT, 100, { [PRIYA]: 100 });
  assert.deepEqual(shareEntries([mine, trip, gone, none], [], groups, {}, ME, FROM), []);
  assert.equal(shareEntries([trip], [], groups, { [TRIP]: { on: true, from: FROM } }, ME, FROM).length, 1, 'the trip counts once its switch is on');
  assert.deepEqual(shareEntries([shared('e5', PRIYA, FLAT, 100, { [ME]: 50 })], [], groups, {}, null, FROM), [], 'nobody signed in');
});

test('an expense whose share you already added by hand is never counted twice', () => {
  const rent = shared('e1', PRIYA, FLAT, 9000, { [ME]: 3000, [PRIYA]: 6000 });
  const byHand: Entry = { ...makeEntry({ amount: 3000, category: 'Rent', date: '2026-11-05', method: null, note: 'my share', shareOf: 'e1' }, '2026-11-06T10:00:00.000Z'), owner_id: ME };
  assert.deepEqual(shareEntries([rent], [byHand], groups, {}, ME, FROM), []);
  const removed = { ...byHand, deleted_at: '2026-11-07T10:00:00.000Z' };
  assert.equal(shareEntries([rent], [removed], groups, {}, ME, FROM).length, 1, 'if the manual one was deleted, the share counts again');
});

test('choices read from storage are checked', () => {
  const good = { on: false, from: '2026-11-10' };
  assert.deepEqual(cleanShareSwitches({ [FLAT.toUpperCase()]: good, [TRIP]: { on: true, from: '2026-11-11' }, nope: good, [PRIYA]: 'yes', [ME]: { on: 'yes', from: '2026-11-10' }, '00000000-0000-4000-8000-0000000000d4': { on: true, from: 'yesterday' } }), { [FLAT]: good, [TRIP]: { on: true, from: '2026-11-11' } });
  for (const bad of [null, [], 'x', 5]) assert.deepEqual(cleanShareSwitches(bad), {});
});

test('turning it on counts from the start of this month; the chips name the day it counts from', () => {
  assert.equal(monthStart('2026-11-27'), '2026-11-01');
  assert.equal(fromChoice('2026-11-01', '2026-11-27'), 'month');
  assert.equal(fromChoice('2026-11-27', '2026-11-27'), 'today');
  assert.equal(fromChoice('2026-10-15', '2026-11-27'), 'pick', 'a day of an earlier month is another day');
  assert.equal(fromChoice('2026-11-01', '2026-11-01'), 'month', 'on the 1st, the start of the month wins');
});

// ---- a share added by hand whose expense changed since (2.3.5)
const T5 = '2026-11-29T10:00:00.000Z';
const rentOf = (over: Partial<Entry> = {}): Entry => shared('r1', PRIYA, FLAT, 9000, { [ME]: 3000, [PRIYA]: 6000 }, { entry_date: '2026-11-29', note: 'Room rent · flat', updated_at: '2026-11-30T10:00:00.000Z', ...over });
const handShare = (over: Partial<Entry> = {}): Entry =>
  ({ ...makeEntry({ amount: 3000, category: 'Rent', date: '2026-11-29', method: null, note: 'my share', shareOf: 'r1' }, T5), id: 'm1', owner_id: ME, ...over });
const found = (of: Entry, mine: Entry = handShare(), kept: string[] = []): StaleShare[] => staleShares([mine], [of], ME, kept);

test('a share added by hand that matches its expense is never asked about, nor is another day of the same month', () => {
  assert.deepEqual(found(rentOf()), []);
  assert.deepEqual(found(rentOf({ entry_date: '2026-11-01' })), [], 'no total changes');
  assert.deepEqual(found(rentOf({ amount: 9100, shares: { [ME]: 3000, [PRIYA]: 6100 } })), [], 'the total changed, your share did not');
  assert.deepEqual(found(rentOf({ note: 'Rent', category: 'Bills' })), [], 'its words are the friend\'s');
});

test('moved to another month, another figure, both, or gone: each is found', () => {
  const what = (s: StaleShare[]) => s.map((x) => [x.moved, x.amount, x.gone, x.share]);
  assert.deepEqual(what(found(rentOf({ entry_date: '2026-12-01' }))), [[true, false, false, 3000]]);
  assert.deepEqual(what(found(rentOf({ entry_date: '2026-10-31' }))), [[true, false, false, 3000]], 'an earlier month too');
  assert.deepEqual(what(found(rentOf({ entry_date: '2027-11-29' }))), [[true, false, false, 3000]], 'the same month of another year');
  assert.deepEqual(what(found(rentOf({ shares: { [ME]: 3500, [PRIYA]: 5500 } }))), [[false, true, false, 3500]]);
  assert.deepEqual(what(found(rentOf({ entry_date: '2026-12-01', shares: { [ME]: 3500, [PRIYA]: 5500 } }))), [[true, true, false, 3500]]);
  assert.deepEqual(what(found(rentOf({ shares: { [PRIYA]: 9000 } }))), [[false, false, true, 0]], 'you are no longer in it');
  assert.deepEqual(what(found(rentOf({ deleted_at: T5 }))), [[false, false, true, 0]], 'deleted');
  assert.deepEqual(what(found(rentOf({ deleted_at: T5, entry_date: '2026-12-01' }))), [[false, false, true, 0]], 'deleted after it was moved: gone, nothing else');
});

test('only your own live payments that came from an expense held here are looked at', () => {
  const moved = rentOf({ entry_date: '2026-12-01' });
  assert.equal(found(moved).length, 1);
  assert.deepEqual(found(moved, handShare({ deleted_at: T5 })), [], 'deleted');
  assert.deepEqual(found(moved, handShare({ share_of: null })), [], 'an ordinary payment');
  assert.deepEqual(found(moved, handShare({ share_of: 'other' })), [], 'its expense is not here (you left the group, or it is not pulled yet)');
  assert.deepEqual(found(moved, handShare({ group_id: FLAT })), []);
  assert.deepEqual(staleShares([handShare()], [moved], null), [], 'signed out');
  const two = staleShares([handShare({ id: 'a', entry_date: '2026-10-01' }), handShare({ id: 'c' }), handShare({ id: 'b' })], [moved], ME);
  assert.deepEqual(two.map((s) => s.mine.id), ['b', 'c', 'a'], 'the newest first');
});

test('Leave it as it is holds until the payment or the expense changes again', () => {
  const moved = rentOf({ entry_date: '2026-12-01' });
  const kept = [keptKey(found(moved)[0]!)];
  assert.deepEqual(found(moved, handShare(), kept), []);
  assert.equal(found(rentOf({ entry_date: '2027-01-01' }), handShare(), kept).length, 1, 'moved again');
  assert.equal(found(rentOf({ entry_date: '2026-12-01', shares: { [ME]: 3500, [PRIYA]: 5500 } }), handShare(), kept).length, 1, 'your share changed');
  assert.equal(found({ ...moved, deleted_at: T5 }, handShare(), kept).length, 1, 'deleted');
  assert.equal(found(moved, handShare({ amount: 2000 }), kept).length, 1, 'your payment changed');
  assert.equal(found(moved, handShare({ entry_date: '2026-10-29' }), kept).length, 1, 'its day changed');
  assert.equal(found(moved, handShare({ id: 'm2' }), kept).length, 1, 'another payment');
});

test('Update my share makes it match: the figure, and the day only when the month differs; December then has it once', () => {
  const fixed = (of: Entry) => { const s = found(of)[0]!; return editEntry(s.mine, shareFix(s), T5); };
  const dec = fixed(rentOf({ entry_date: '2026-12-01' }));
  assert.deepEqual([dec.amount, dec.entry_date, dec.share_of, dec.category, dec.note, dec.dirty], [3000, '2026-12-01', 'r1', 'Rent', 'my share', 1]);
  assert.deepEqual(found(rentOf({ entry_date: '2026-12-01' }), dec), []);
  const amount = fixed(rentOf({ entry_date: '2026-11-03', shares: { [ME]: 3500, [PRIYA]: 5500 } }));
  assert.deepEqual([amount.amount, amount.entry_date], [3500, '2026-11-29'], 'the day stays when the month is the same');
  assert.deepEqual(shareFix(found(rentOf({ entry_date: '2026-11-03', shares: { [ME]: 3500, [PRIYA]: 5500 } }))[0]!), { amount: 3500 });
  assert.deepEqual([fixed(rentOf({ entry_date: '2026-12-01', shares: { [ME]: 3500, [PRIYA]: 5500 } }))].map((e) => [e.amount, e.entry_date]), [[3500, '2026-12-01']]);
  // counted once, in December
  const moved = rentOf({ entry_date: '2026-12-01' });
  assert.deepEqual(budgetEntries([dec, ...shareEntries([moved], [dec], groups, {}, ME, FROM)], ME).map((e) => [e.entry_date, e.amount]), [['2026-12-01', 3000]]);
  // Undo
  const back = restoreEntry(dec, handShare(), T5);
  assert.deepEqual([back.entry_date, back.amount, back.share_of], ['2026-11-29', 3000, 'r1']);
  assert.equal(found(moved, back).length, 1, 'asked about again');
});

test('the words say what changed and what the budget still has', () => {
  const says = (of: Entry) => staleText(found(of)[0]!);
  assert.equal(says(rentOf({ entry_date: '2026-12-01' })), `Room rent is on ${shortDate('2026-12-01')} now. Your ₹3,000 of it is still in November 2026.`);
  assert.equal(says(rentOf({ shares: { [ME]: 3500, [PRIYA]: 5500 } })), 'Your share of Room rent is ₹3,500 now. Your budget has ₹3,000.');
  assert.equal(says(rentOf({ entry_date: '2026-12-01', shares: { [ME]: 3500, [PRIYA]: 5500 } })), `Room rent is on ${shortDate('2026-12-01')} now and your share is ₹3,500. Your budget has ₹3,000 in November 2026.`);
  assert.equal(says(rentOf({ deleted_at: T5, note: '' })), 'Rent was deleted, or you no longer share in it. Your budget still has ₹3,000 of it.');
});

test('only an expense changed after the share was added is looked at: what you chose yourself is your own choice; income never is', () => {
  const asMade = { updated_at: '2026-11-29T09:00:00.000Z' };
  assert.deepEqual(found(rentOf(asMade), handShare({ entry_date: '2026-12-01' })), [], 'another day picked when adding');
  assert.deepEqual(found(rentOf(asMade), handShare({ amount: 2500 })), [], 'another figure');
  assert.deepEqual(found(rentOf({ updated_at: T5, entry_date: '2026-12-01' })), [], 'the same moment');
  assert.equal(found(rentOf({ entry_date: '2026-12-01' }), handShare({ updated_at: '2027-01-01T00:00:00.000Z' })).length, 1, 'changed after it was added, though the payment was edited later (or put back by Undo)');
  assert.deepEqual(found(rentOf({ entry_date: '2026-12-01' }), handShare({ kind: 'in' })), []);
  assert.equal(found(rentOf({ ...asMade, deleted_at: T5 }))[0]?.gone, true, 'a deletion is always said, also from a phone whose clock is behind');
  assert.equal(found(rentOf({ ...asMade, shares: { [PRIYA]: 9000 } }))[0]?.gone, true);
});

// ---- what Month leaves out (2.3.9)
const FAM = '00000000-0000-4000-8000-0000000000c3';
const named = [{ id: FLAT, kind: 'flatmates' as const, name: 'Flat' }, { id: TRIP, kind: 'trip' as const, name: 'Hills' }, { id: FAM, kind: 'family' as const, name: 'Home' }];
const flatRent = (id: string, day: string, group = FLAT, over: Partial<Entry> = {}) => shared(id, PRIYA, group, 15000, { [ME]: 9000, [PRIYA]: 6000 }, { entry_date: day, note: 'Room rent', ...over });
const omitted = (groupEntries: Entry[], o: Partial<LeftOutInput> = {}) =>
  leftOut({ groupEntries, mine: [], groups: named, sw: {}, me: ME, defaultFrom: '2026-11-20', month: '2026-12', today: '2026-12-01', kept: [], ...o });
const SWITCHED_OFF: ShareSwitches = { [FLAT]: { on: false, from: '2026-11-25' } };
const ownPay = (over: Partial<Entry> = {}): Entry => ({ ...makeEntry({ amount: 9000, category: 'rent', date: '2026-12-03', method: null, note: '' }, '2026-12-03T10:00:00.000Z'), owner_id: ME, ...over });

test('what is left out is exactly what is not counted, whatever the choices', () => {
  const list = [flatRent('r1', '2026-12-01'), flatRent('r2', '2026-12-09'), flatRent('t1', '2026-12-05', TRIP), flatRent('old', '2026-11-30'), flatRent('gone', '2026-12-01', FLAT, { deleted_at: '2026-12-02T10:00:00.000Z' }),
    flatRent('nobody', '2026-12-01', FLAT, { owner_id: null }), shared('mine', ME, FLAT, 100, { [ME]: 100 }, { entry_date: '2026-12-02' }), shared('none', PRIYA, FLAT, 100, { [PRIYA]: 100 }, { entry_date: '2026-12-02' })];
  const choices: ShareSwitches[] = [{}, SWITCHED_OFF, { [FLAT]: { on: true, from: '2026-12-05' } }, { [FLAT]: { on: true, from: '2026-12-09' } }, { [FLAT]: { on: true, from: '2026-12-01' }, [TRIP]: { on: true, from: '2026-12-01' } }];
  for (const sw of choices) for (const defaultFrom of ['2026-11-20', '2026-12-01', '2026-12-09', '2026-12-20']) {
    const counted = shareEntries(list, [], named, sw, ME, defaultFrom).filter((e) => e.entry_date.startsWith('2026-12')).reduce((n, e) => n + e.amount, 0);
    assert.equal(counted + omitted(list, { sw, defaultFrom }).reduce((n, l) => n + l.amount, 0), 27000, `${JSON.stringify(sw)} ${defaultFrom}`);
  }
  assert.deepEqual(omitted(list), [{ id: TRIP, name: 'Hills', what: 'Room rent', amount: 9000, count: 1, from: null, ask: false, more: 0, twin: null }]);
  assert.deepEqual(omitted(list, { sw: SWITCHED_OFF })[0], { id: FLAT, name: 'Flat', what: 'Room rent', amount: 18000, count: 2, from: null, ask: true, more: 0, twin: null });
  assert.deepEqual(omitted(list, { me: null }), []);
  assert.equal(omitted(list, { sw: SWITCHED_OFF, mine: [ownPay({ share_of: 'r1' })] })[0]!.amount, 9000, 'the one added by hand is in');
  const paise = [flatRent('p1', '2026-12-01', FLAT, { shares: { [ME]: 0.1, [PRIYA]: 1 } }), flatRent('p2', '2026-12-02', FLAT, { shares: { [ME]: 0.2, [PRIYA]: 1 } })];
  assert.equal(omitted(paise, { sw: SWITCHED_OFF })[0]!.amount, 0.3);
  assert.deepEqual(omitted(list, { sw: SWITCHED_OFF, shown: (c) => c !== 'Rent' }), [], 'only the categories shown');
});

test('Month asks about this month or a later one; it only says it for one that is over, one left out on purpose, a family or a trip that is off', () => {
  const ask = (o: Partial<LeftOutInput>, list = [flatRent('r1', '2026-12-01')]) => omitted(list, o).map((l) => l.ask);
  assert.deepEqual(ask({ sw: SWITCHED_OFF }), [true]);
  assert.deepEqual(ask({ sw: SWITCHED_OFF, kept: [leftKey(FLAT, null)] }), [false], 'left out on purpose');
  assert.deepEqual(ask({ sw: SWITCHED_OFF, kept: [leftKey(FLAT, '2026-12-10'), leftKey(TRIP, null)] }), [true], 'another choice, or another group, was');
  assert.deepEqual(ask({ defaultFrom: '2026-12-10' }), [true], 'counting by default began later');
  assert.deepEqual(ask({ defaultFrom: '2026-12-10', kept: [leftKey(FLAT, '2026-12-10')] }), [false]);
  assert.deepEqual(ask({ sw: SWITCHED_OFF, month: '2027-01' }, [flatRent('r1', '2027-01-05')]), [true], 'a later month');
  assert.deepEqual(ask({ sw: SWITCHED_OFF, today: '2027-01-01' }), [false], 'a month that is over');
  const fam = [flatRent('f1', '2026-12-01', FAM)];
  assert.deepEqual(ask({}, fam), [false], 'a family is off as it starts');
  assert.deepEqual(ask({ sw: { [FAM]: { on: true, from: '2026-12-10' } } }, fam), [true], 'switched on from a later day');
});

test('Count it only adds: nothing that was counted before goes, in any month', () => {
  const list = ['2026-10-01', '2026-11-01', '2026-11-25', '2026-12-01', '2026-12-09', '2027-01-01'].map((d, i) => flatRent(`e${i}`, d));
  for (const [sw, defaultFrom] of [[SWITCHED_OFF, '2026-10-01'], [{}, '2026-12-05'], [{ [FLAT]: { on: true, from: '2026-12-05' } }, '2026-10-01']] as [ShareSwitches, string][]) {
    const ids = (x: ShareSwitches) => shareEntries(list, [], named, x, ME, defaultFrom).map((e) => e.share_of);
    const after = ids({ ...sw, [FLAT]: countFrom('2026-12-06') });
    assert.ok(ids(sw).every((id) => after.includes(id)));
    assert.deepEqual(after, ['e3', 'e4', 'e5'], 'from the 1st of this month');
    assert.deepEqual(omitted(list, { sw: { ...sw, [FLAT]: countFrom('2026-12-06') }, defaultFrom }), []);
  }
});

test('a payment of your own that looks like it: the same category and figure, in the same month or within a week', () => {
  const rent = flatRent('r1', '2026-12-01');
  const of = (m: Entry, o: Partial<LeftOutInput> = {}, list = [flatRent('r0', '2026-12-02', FLAT, { category: 'Bills', shares: { [ME]: 5, [PRIYA]: 1 } }), rent]) => omitted(list, { sw: SWITCHED_OFF, mine: [m], ...o })[0]?.twin ?? null;
  assert.equal(of(ownPay())!.of.id, 'r1', 'the category however it is written');
  assert.equal(of(ownPay())!.mine.amount, 9000);
  for (const entry_date of ['2026-11-24', '2026-11-30', '2026-12-31']) assert.ok(of(ownPay({ entry_date })), entry_date);
  for (const over of [{ amount: 8999 }, { category: 'Groceries' }, { entry_date: '2026-11-23' }, { entry_date: '2025-12-01' }, { share_of: 'other' }, { group_id: FLAT }, { kind: 'in' as const }, { deleted_at: '2026-12-04T10:00:00.000Z' }]) assert.equal(of(ownPay(over)), null, JSON.stringify(over));
  // over everything Count it brings in: this month's rent while a later month, or another category, is on screen; not what it leaves out
  assert.equal(of(ownPay(), { month: '2027-01' }, [rent, flatRent('r2', '2027-01-05')])!.of.id, 'r1');
  assert.equal(of(ownPay(), { shown: (c) => c === 'Bills' })!.of.id, 'r1');
  assert.equal(of(ownPay({ entry_date: '2026-11-03' }), {}, [flatRent('old', '2026-11-02'), rent]), null);
});

test('what else Count it brings in, beyond what the note names', () => {
  const list = [flatRent('old', '2026-11-30'), flatRent('r1', '2026-12-01'), flatRent('b1', '2026-12-02', FLAT, { category: 'Bills' }), flatRent('r2', '2027-01-05'), flatRent('t', '2026-12-01', TRIP)];
  const more = (o: Partial<LeftOutInput>) => omitted(list, { sw: SWITCHED_OFF, ...o }).find((l) => l.id === FLAT)!.more;
  assert.equal(more({}), 1, 'January');
  assert.equal(more({ month: '2027-01' }), 2);
  assert.equal(more({ shown: (c) => c === 'Bills' }), 2);
  assert.equal(more({ month: '2026-11' }), 3);
  assert.equal(more({ sw: { [FLAT]: { on: true, from: '2026-12-02' } } }), 0);
});

test('Count it and its Undo: never over an earlier start, never over a later choice', () => {
  const today = '2026-12-06';
  const other = { [TRIP]: { on: true, from: '2026-10-01' } };
  const set = { ...other, [FLAT]: { on: true, from: '2026-12-01' } };
  const early = { [FLAT]: { on: true, from: '2026-10-01' } };
  assert.deepEqual(withCounted({ ...other, ...SWITCHED_OFF }, FLAT, today), set);
  assert.deepEqual(withCounted(other, FLAT, today), set);
  assert.deepEqual(withCounted({ ...other, [FLAT]: { on: true, from: '2026-12-05' } }, FLAT, today), set);
  assert.equal(withCounted(early, FLAT, today), early, 'another window already counts from earlier');
  assert.deepEqual(withCounted({ [FLAT]: { on: false, from: '2026-10-01' } }, FLAT, today), { [FLAT]: { on: true, from: '2026-12-01' } });
  assert.deepEqual(withoutCounted(set, FLAT, today, SWITCHED_OFF[FLAT]), { ...other, ...SWITCHED_OFF });
  assert.deepEqual(withoutCounted(set, FLAT, today, undefined), other);
  for (const later of [{ [FLAT]: { on: true, from: '2026-11-01' } }, { [FLAT]: { on: false, from: '2026-12-01' } }, {}] as ShareSwitches[]) assert.equal(withoutCounted(later, FLAT, today, SWITCHED_OFF[FLAT]), later);
  assert.equal(leftKey(FLAT, null), `${FLAT}|off`, 'the stored form');
  assert.equal(leftKey(FLAT, '2026-12-10'), `${FLAT}|2026-12-10`);
});

test('the words say what is left out, how much of it is yours, why, and what may be in already', () => {
  const l: LeftOut = { id: FLAT, name: 'Flat', what: 'Room rent', amount: 9000, count: 1, from: null, ask: true, more: 0, twin: null };
  assert.equal(leftOutText(l), 'Not counted here: Room rent in Flat (your share: ₹9,000). In my month is off for this group on this device.');
  assert.match(leftOutText({ ...l, count: 2 }), /^Not counted here: Room rent and 1 more in Flat/);
  assert.equal(leftOutText({ ...l, count: 3, from: '2026-12-10' }), `Not counted here: Room rent and 2 more in Flat (your share: ₹9,000). On this device the group counts from ${shortDate('2026-12-10')}.`);
  assert.equal(moreText(l, '2026-12-06'), '');
  assert.equal(moreText({ ...l, more: 2 }, '2026-12-06'), `Counting it also brings in 2 more from ${shortDate('2026-12-01')} on.`);
  const twin = { mine: ownPay({ note: 'Rent by cash · HDFC' }), of: flatRent('r1', '2026-12-01') };
  const like = `You have a payment of your own like Room rent: Rent by cash ₹9,000, ${shortDate('2026-12-03')}. If it is the same one, it would count twice.`;
  assert.equal(twinText(l), '');
  assert.equal(twinText({ ...l, twin }), `${like} Then leave this out.`);
  const several = `${like} Then leave this out, and add the others one by one: open each in the group, Add my share.`;
  assert.equal(twinText({ ...l, twin, count: 2 }), several);
  assert.equal(twinText({ ...l, twin, more: 1 }), several);
  assert.match(omitted([flatRent('a', '2026-12-01', FLAT, { note: 'First' }), flatRent('b', '2026-12-02', FLAT, { note: 'Second' })], { sw: SWITCHED_OFF })[0]!.what, /First/);
});
