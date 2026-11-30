import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeRepeats, changeFrom, cleanGroupRepeat, inRepeat, logMonth, loggedFor, moveNote, nextMonth, prevMonth, repeatDate, repeatState, scaleShares, sharesTotal, skipMonth } from '../../src/core/groupRepeats.ts';
import type { GroupRepeat } from '../../src/core/groupRepeats.ts';
import type { Entry } from '../../src/core/logic.ts';
import { cleanEntry, mergeRemote } from '../../src/core/logic.ts';
import { doneText, repeatTag, stopQuestion, twiceText } from '../../src/features/groups/repeatText.ts';
import { monthIn, shortDate } from '../../src/core/format.ts';
import { isoDate } from '../../src/core/logic.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(1);
const AARAV = U(2);
const RIA = U(3);
const G = U(10);
const T = '2026-11-01T10:00:00.000Z';

const rent = (over: Partial<GroupRepeat> = {}): GroupRepeat => ({
  id: U(20), group_id: G, category: 'Rent', note: '', amount: 18000, day: 1, paid_by: ME, shares: { [ME]: 10000, [AARAV]: 8000 },
  done_through: '2026-11', created_by: ME, created_at: T, change: 'add', change_month: null, changed_by: ME, changed_at: T, stopped_at: null, ...over,
});

const logged = (month: string, by = AARAV, over: Partial<Entry> = {}): Entry => ({
  id: U(30), owner_id: by, entry_date: `${month}-01`, kind: 'out', category: 'Rent', amount: 18000, note: '', method: null, created_at: T, updated_at: T,
  deleted_at: null, exported_at: null, group_id: G, paid_by: ME, shares: { [ME]: 10000, [AARAV]: 8000 }, share_of: null, repeat_id: U(20), repeat_month: month, dirty: 0, ...over,
});

test('months roll over the year, and a day the month does not have moves to its last day', () => {
  assert.equal(nextMonth('2026-11'), '2026-12');
  assert.equal(nextMonth('2026-12'), '2027-01');
  assert.equal(prevMonth('2027-01'), '2026-12');
  assert.equal(prevMonth('2026-11'), '2026-10');
  assert.equal(repeatDate(31, '2026-11'), '2026-11-30');
  assert.equal(repeatDate(30, '2027-02'), '2027-02-28');
  assert.equal(repeatDate(29, '2028-02'), '2028-02-29');
  assert.equal(repeatDate(1, '2026-12'), '2026-12-01');
});

test('on its day and after, a month that is not done is due; before its day it is upcoming', () => {
  const r = rent({ day: 5 });
  assert.deepEqual(repeatState(r, '2026-12-05', []), { kind: 'due', month: '2026-12', date: '2026-12-05', today: true });
  assert.deepEqual(repeatState(r, '2026-12-09', []), { kind: 'due', month: '2026-12', date: '2026-12-05', today: false });
  assert.deepEqual(repeatState(r, '2026-12-04', []), { kind: 'upcoming', month: '2026-12', date: '2026-12-05' });
  // never done (a server row that lost its first month): this month is offered all the same
  assert.equal(repeatState(rent({ done_through: null }), '2026-12-01', []).kind, 'due');
  // months the app was not opened in are not offered: only this one
  assert.deepEqual(repeatState(rent({ done_through: '2026-08' }), '2026-12-02', []), { kind: 'due', month: '2026-12', date: '2026-12-01', today: false });
});

test('a done month says whether it was logged (with its expense), skipped (and by whom) or just done, and when the next one is', () => {
  const r = rent({ done_through: '2026-12' });
  const e = logged('2026-12');
  assert.deepEqual(repeatState(r, '2026-12-03', [e]), { kind: 'logged', month: '2026-12', entry: e, next: '2027-01-01', count: 1 });
  // a deleted expense is not the month's log; the month stays done
  assert.deepEqual(repeatState(r, '2026-12-03', [{ ...e, deleted_at: T }]), { kind: 'done', month: '2026-12', next: '2027-01-01' });
  const skipped = rent({ done_through: '2026-12', change: 'skip', change_month: '2026-12', changed_by: AARAV });
  assert.deepEqual(repeatState(skipped, '2026-12-03', []), { kind: 'skipped', month: '2026-12', by: AARAV, next: '2027-01-01' });
  // next month skipped ahead too: the next one after that
  const ahead = rent({ done_through: '2027-01', change: 'skip', change_month: '2027-01' });
  assert.deepEqual(repeatState(ahead, '2026-12-03', [e]), { kind: 'logged', month: '2026-12', entry: e, next: '2027-02-01', count: 1 });
});

test('Skip is for this month while it is open, then next month, then nothing; a change starts at the first month not done', () => {
  assert.equal(skipMonth({ id: U(20), done_through: '2026-11' }, '2026-12-10', []), '2026-12');
  assert.equal(skipMonth({ id: U(20), done_through: null }, '2026-12-10', []), '2026-12');
  assert.equal(skipMonth({ id: U(20), done_through: '2026-12' }, '2026-12-10', []), '2027-01');
  assert.equal(skipMonth({ id: U(20), done_through: '2027-01' }, '2026-12-10', []), null);
  assert.equal(changeFrom({ id: U(20), done_through: '2026-11' }, '2026-12-10', []), '2026-12');
  assert.equal(changeFrom({ id: U(20), done_through: '2026-12' }, '2026-12-10', []), '2027-01');
  assert.equal(changeFrom({ id: U(20), done_through: '2027-01' }, '2026-12-10', []), '2027-02');
});

test('only the people in it act on it; the group page lists the ones still going by their day', () => {
  const r = rent();
  assert.ok(inRepeat(r, ME) && inRepeat(r, AARAV));
  assert.ok(!inRepeat(r, RIA) && !inRepeat(r, null));
  assert.ok(inRepeat(rent({ paid_by: RIA }), RIA));
  const list = [rent({ id: U(21), day: 10, category: 'Wifi' }), rent({ id: U(22), stopped_at: T }), rent({ id: U(23), group_id: U(11) }), rent()];
  assert.deepEqual(activeRepeats(list, G).map((x) => x.id), [U(20), U(21)]);
});

test('a new amount scales the shares in proportion, in paise that add up exactly', () => {
  assert.deepEqual(scaleShares({ [ME]: 10000, [AARAV]: 8000 }, 19800), { [ME]: 11000, [AARAV]: 8800 });
  const odd = scaleShares({ [ME]: 1, [AARAV]: 1, [RIA]: 1 }, 100);
  assert.equal(sharesTotal(odd), 100);
  assert.deepEqual(Object.values(odd).sort(), [33.33, 33.33, 33.34]);
  assert.deepEqual(scaleShares({ [ME]: 0, [AARAV]: 0 }, 50), { [ME]: 50, [AARAV]: 0 });
  assert.deepEqual(scaleShares({}, 50), {});
});

test('rows from the server are checked and anything malformed is dropped', () => {
  const row = { ...rent(), amount: '18000.00', shares: { [ME]: 10000, [AARAV]: 8000 }, synced_at: T };
  const ok = cleanGroupRepeat(row);
  assert.ok(ok);
  assert.equal(ok.amount, 18000);
  assert.equal(cleanGroupRepeat({ ...row, id: 'nope' }), null);
  assert.equal(cleanGroupRepeat({ ...row, amount: 0 }), null);
  assert.equal(cleanGroupRepeat({ ...row, shares: { [ME]: 10000, [AARAV]: 7000 } }), null, 'shares that do not add up');
  assert.equal(cleanGroupRepeat({ ...row, day: 32 }), null);
  assert.equal(cleanGroupRepeat({ ...row, done_through: '2026-13' }), null);
  assert.equal(cleanGroupRepeat({ ...row, change: 'log' }), null);
  assert.equal(cleanGroupRepeat({ ...row, stopped_at: 'later' }), null);
  assert.equal(cleanGroupRepeat({ ...row, category: '' }), null);
  assert.equal(cleanGroupRepeat(null), null);
});

test('an expense keeps the repeat and month it was logged for only when both are well formed and it is shared', () => {
  const base = { ...logged('2026-12'), dirty: undefined };
  const e = cleanEntry(base);
  assert.equal(e?.repeat_id, U(20));
  assert.equal(e?.repeat_month, '2026-12');
  assert.equal(cleanEntry({ ...base, repeat_month: '2026-1' })?.repeat_id, undefined);
  assert.equal(cleanEntry({ ...base, repeat_id: 'x' })?.repeat_month, undefined);
  const priv = cleanEntry({ ...base, group_id: null, paid_by: null, shares: null });
  assert.ok(priv && !('repeat_id' in priv));
  const plain = cleanEntry({ ...base, repeat_id: null, repeat_month: null });
  assert.ok(plain && !('repeat_id' in plain), 'an ordinary expense has no link at all, so it compares equal to one saved before 2.2');
});

test('a local copy that wins the merge still takes the repeat link from the server (pulled before 2.2, or saved after a lost answer)', () => {
  const remote = { ...logged('2026-12'), dirty: 0 as const };
  const { repeat_id: _id, repeat_month: _m, ...local } = remote;
  const same = mergeRemote({ ...local, dirty: 0 }, remote);
  assert.equal(same.repeat_id, U(20));
  assert.equal(same.repeat_month, '2026-12');
  const newer = mergeRemote({ ...local, note: 'flat', updated_at: '2026-12-02T00:00:00.000Z', dirty: 1 }, remote);
  assert.equal(newer.note, 'flat', 'the newer local edit still wins');
  assert.equal(newer.repeat_id, U(20));
  assert.equal(newer.dirty, 1);
  const plain = { ...local, dirty: 0 as const };
  assert.equal(mergeRemote(plain, { ...plain }), plain, 'nothing to take: the same object comes back, so nothing is written');
});

// Logged for November on 29 November, its date then moved to 1 December (it could not be dated ahead when it was set up).
const toDec = (over: Partial<Entry> = {}): Entry => logged('2026-11', ME, { entry_date: '2026-12-01', ...over });

test('an expense counts for the month it was logged for, or for the later month its date was moved to; paid early it keeps its month', () => {
  assert.equal(logMonth(logged('2026-11')), '2026-11');
  assert.equal(logMonth(toDec()), '2026-12');
  assert.equal(logMonth(logged('2026-12', ME, { entry_date: '2026-11-30' })), '2026-12', 'December\'s rent paid on 30 November');
  assert.equal(logMonth(logged('2026-12', ME, { entry_date: '2027-02-03' })), '2027-02');
  assert.equal(logMonth(logged('2026-12', ME, { entry_date: '2027-01-01' })), '2027-01', 'over the year');
  assert.equal(logMonth({ entry_date: '2026-12-05' }), '2026-12', 'no stamp: its date');
  assert.deepEqual(loggedFor({ id: U(20) }, '2026-12', [toDec(), logged('2026-12'), toDec({ deleted_at: T }), toDec({ repeat_id: U(21) })]).length, 2, 'live ones of this repeat only');
  assert.deepEqual(loggedFor({ id: U(20) }, '2026-11', [toDec()]), []);
});

test('only the date decides, not the repeat\'s day: set up on the 29th and moved to the 1st, or its day changed later', () => {
  const e = toDec();
  for (const day of [1, 15, 17, 28, 29, 30, 31]) {
    const r = rent({ day });
    assert.equal(repeatState(r, '2026-11-30', [e]).kind, 'moved', `day ${day}`);
    for (const on of ['2026-12-01', '2026-12-29', '2026-12-31']) assert.equal(repeatState(r, on, [e]).kind, 'logged', `day ${day}, ${on}`);
    assert.equal(repeatState(r, '2027-01-31', [e]).kind, 'due', `day ${day}: January is asked`);
    assert.equal(moveNote(logged('2026-11'), r, '2026-12-01', [], '2026-11-30')!.bad, false, 'and Edit says it');
  }
});

test('a moved expense: this month says where it went, and the month it went to is logged, not asked again', () => {
  const e = toDec();
  const r = rent(); // the server has November done
  assert.deepEqual(repeatState(r, '2026-11-30', [e]), { kind: 'moved', month: '2026-11', entry: e, next: '2027-01-01' });
  for (const day of ['2026-12-01', '2026-12-15', '2026-12-31']) assert.deepEqual(repeatState(r, day, [e]), { kind: 'logged', month: '2026-12', entry: e, next: '2027-01-01', count: 1 }, day);
  assert.deepEqual(repeatState(r, '2027-01-01', [e]), { kind: 'due', month: '2027-01', date: '2027-01-01', today: true }, 'January is asked as usual');
  // also before its day in the month (a repeat on the 5th), and when December was skipped as well
  assert.equal(repeatState(rent({ day: 5 }), '2026-12-02', [e]).kind, 'logged');
  const skipped = rent({ done_through: '2026-12', change: 'skip', change_month: '2026-12' });
  assert.deepEqual(repeatState(skipped, '2026-11-30', [e]), { kind: 'moved', month: '2026-11', entry: e, next: '2027-01-01' });
  assert.deepEqual(repeatState(skipped, '2026-12-01', [e]), { kind: 'logged', month: '2026-12', entry: e, next: '2027-01-01', count: 1 });
  // deleted, or moved back: December is asked again
  assert.equal(repeatState(r, '2026-12-01', [{ ...e, deleted_at: T }]).kind, 'due');
  assert.equal(repeatState(r, '2026-12-01', [logged('2026-11', ME)]).kind, 'due');
  // two months ahead: December is still asked, February is not
  const feb = toDec({ entry_date: '2027-02-01' });
  assert.equal(repeatState(r, '2026-12-01', [feb]).kind, 'due');
  assert.deepEqual(repeatState(rent({ done_through: '2027-01' }), '2027-01-05', [feb, logged('2027-01')]), { kind: 'logged', month: '2027-01', entry: logged('2027-01'), next: '2027-03-01', count: 1 });
  // logged for December as well: that month's own is the one shown
  const dec = logged('2026-12', AARAV, { id: U(31) });
  assert.deepEqual(repeatState(rent({ done_through: '2026-12' }), '2026-12-03', [e, dec]), { kind: 'logged', month: '2026-12', entry: dec, next: '2027-01-01', count: 2 });
  // another repeat's moved expense changes nothing here
  assert.equal(repeatState(r, '2026-11-30', [toDec({ repeat_id: U(21) })]).kind, 'done');
  assert.equal(repeatState(r, '2026-12-01', [toDec({ repeat_id: U(21) })]).kind, 'due');
});

test('an expense paid early (logged for December, dated November) is still December\'s', () => {
  const early = logged('2026-12', AARAV, { entry_date: '2026-11-30' });
  assert.deepEqual(repeatState(rent({ done_through: '2026-12' }), '2026-12-01', [early]), { kind: 'logged', month: '2026-12', entry: early, next: '2027-01-01', count: 1 });
});

test('Skip and Change leave out a month that has an expense moved to it', () => {
  const e = toDec();
  const nov = { id: U(20), done_through: '2026-11' };
  assert.equal(skipMonth(nov, '2026-11-30', []), '2026-12');
  assert.equal(skipMonth(nov, '2026-11-30', [e]), null, 'December needs no skip');
  assert.equal(skipMonth(nov, '2026-12-01', [e]), null);
  assert.equal(skipMonth(nov, '2027-01-02', [e]), '2027-01');
  assert.equal(skipMonth(nov, '2026-11-30', [toDec({ repeat_id: U(21) })]), '2026-12');
  assert.equal(changeFrom(nov, '2026-11-30', [e]), '2027-01');
  assert.equal(changeFrom(nov, '2026-12-01', [e]), '2027-01');
  assert.equal(changeFrom(nov, '2026-12-01', []), '2026-12');
  assert.equal(changeFrom({ id: U(20), done_through: null }, '2026-12-01', []), '2026-12');
  assert.equal(changeFrom({ id: U(20), done_through: null }, '2026-12-01', [e]), '2027-01');
});

test('the card and Edit say where a moved expense counts', () => {
  const e = toDec();
  const r = rent();
  const name = (u: string) => (u === AARAV ? 'Aarav' : '?');
  const moved = repeatState(r, '2026-11-30', [e]);
  // (the dates in words come from shortDate, which adds the year when it is not this one)
  assert.deepEqual(repeatTag(moved), { text: `Moved to ${shortDate('2026-12-01')}`, tone: 'good' });
  assert.ok(moved.kind === 'moved');
  assert.equal(doneText(moved, ME, name), `You logged it on ${shortDate(isoDate(new Date(T)))}: you paid ₹18,000, and you are owed ₹8,000. Next on ${shortDate('2027-01-01')}.`);
  assert.deepEqual(repeatTag(repeatState(r, '2026-12-01', [e])), { text: 'December logged', tone: 'good' });
  const dec = logged('2026-12', AARAV, { id: U(31) });
  assert.equal(twiceText(repeatState(rent({ done_through: '2026-12' }), '2026-12-03', [e, dec])), '2 expenses of this repeat count for December. If it was logged twice, whoever added one can delete it.');
  assert.equal(twiceText(repeatState(r, '2026-12-03', [e])), null);
  assert.equal(twiceText(moved), null);
  const nov = logged('2026-11');
  const note = (x: Entry, date: string, all: Entry[], rep: GroupRepeat | undefined = r) => moveNote(x, rep, date, all, '2026-12-05');
  const counts = { text: 'It was logged for November. With this date it counts as December, so December is not asked again.', bad: false };
  const second = { text: 'December already has one from this repeat: this would be a second.', bad: true };
  assert.deepEqual(note(nov, '2026-12-01', [nov]), counts);
  assert.deepEqual(note(e, e.entry_date, [e]), counts, 'already moved: still said, and its own expense is not a second one');
  assert.deepEqual(note(nov, '2026-12-01', [nov, dec]), second);
  assert.deepEqual(note(nov, '2026-12-01', [nov, toDec({ id: U(32) })]), second, 'one moved there counts too');
  assert.deepEqual(note({ ...e, id: U(33) }, e.entry_date, [{ ...e, id: U(33) }, dec]), second, 'already moved beside another: still said');
  // October's was moved to November, this one to December: moving it back makes two in November
  const oct = logged('2026-10', ME, { id: U(34), entry_date: '2026-11-01' });
  assert.deepEqual(note(e, '2026-11-01', [e, oct]), { text: 'November already has one from this repeat: this would be a second.', bad: true });
  // a year on, the year is said
  assert.deepEqual(note(nov, '2027-11-15', [nov]), { text: 'It was logged for November 2026. With this date it counts as November 2027, so November 2027 is not asked again.', bad: false });
  // nothing to say
  assert.equal(note(nov, '2026-11-15', [nov]), null, 'another day of its month');
  assert.equal(note(nov, '2026-11-15', [nov, oct]), null, 'its own month, unchanged, though another counts there');
  assert.equal(note(nov, '2026-10-15', []), null, 'an earlier month: it keeps its own');
  assert.equal(note({ ...nov, repeat_id: undefined, repeat_month: undefined }, '2026-12-01', []), null, 'an ordinary expense');
  assert.equal(moveNote(nov, undefined, '2026-12-01', [nov], '2026-12-05'), null, 'a repeat that is not here');
  assert.equal(note(nov, '2026-12-01', [nov], rent({ stopped_at: T })), null, 'one that was stopped');
  assert.equal(note(nov, '', [nov]), null, 'no date yet');
  assert.equal(note(nov, '2026-12-45', [nov]), null, 'not a date');
});

test('the next date steps over every month that has one, from the last month done', () => {
  const dec = toDec();
  const jan = logged('2026-11', ME, { id: U(35), entry_date: '2027-01-01' });
  assert.equal((repeatState(rent(), '2026-12-01', [dec, jan]) as { next: string }).next, '2027-02-01', 'two in a row');
  assert.equal((repeatState(rent(), '2026-11-30', [dec, jan]) as { next: string }).next, '2027-02-01', 'two in a row, from this month');
  assert.equal((repeatState(rent({ done_through: '2026-09' }), '2026-12-01', [dec]) as { next: string }).next, '2027-01-01', 'after a gap: never a month gone by');
  const feb = logged('2026-11', ME, { id: U(36), entry_date: '2027-02-01' });
  assert.equal((repeatState(rent(), '2026-12-01', [dec, feb]) as { next: string }).next, '2027-01-01', 'a gap is asked');
  assert.equal((repeatState(rent({ done_through: '2027-01' }), '2026-12-01', [dec]) as { next: string }).next, '2027-02-01', 'January is done on the server');
  assert.equal(changeFrom({ id: U(20), done_through: '2027-01' }, '2026-12-01', [dec]), '2027-02');
  assert.equal(changeFrom({ id: U(20), done_through: '2026-10' }, '2026-12-01', [jan]), '2026-12', 'this month is open');
});

// ---- set up with a first expense for a later month (2.3.8)
test('a repeat that starts in a later month asks for nothing before it, then goes on as usual', () => {
  const r = rent({ day: 5, done_through: '2027-02', changed_by: ME });
  const e = logged('2027-02', ME, { entry_date: '2027-02-05' });
  for (const day of ['2026-11-30', '2026-12-05', '2027-01-31']) {
    assert.deepEqual(repeatState(r, day, [e]), { kind: 'starts', month: day.slice(0, 7), entry: e, next: '2027-03-05' });
    assert.equal(skipMonth(r, day, [e]), null, 'nothing to skip before it');
    assert.equal(changeFrom(r, day, [e]), '2027-03', 'a change is for the months after the first');
  }
  assert.deepEqual(repeatState(r, '2027-02-01', [e]), { kind: 'logged', month: '2027-02', entry: e, next: '2027-03-05', count: 1 });
  assert.equal(skipMonth(r, '2027-02-01', [e]), '2027-03');
  assert.equal(repeatState(r, '2027-03-05', [e]).kind, 'due');
});

test('its first expense moved or deleted before it starts', () => {
  const r = rent({ day: 5, done_through: '2027-01' });
  const at = (entry_date: string, over: Partial<Entry> = {}) => logged('2027-01', ME, { entry_date, ...over });
  const early = at('2026-12-20'); // dated earlier: still January's
  assert.equal(repeatState(r, '2026-12-19', [early]).kind, 'starts');
  assert.deepEqual(repeatState(r, '2026-12-20', [early]), { kind: 'upcoming', month: '2027-02', date: '2027-02-05' }, 'never "starts" on a day that has passed');
  const gone = at('2027-01-05', { deleted_at: T });
  for (const change of ['add', 'edit'] as const) {
    assert.deepEqual(repeatState(rent({ day: 5, done_through: '2027-01', change }), '2026-12-25', [gone]), { kind: 'upcoming', month: '2027-02', date: '2027-02-05' }, 'only the next date is left to say');
  }
  assert.equal(repeatState(r, '2026-12-25', [{ ...at('2027-01-05'), repeat_id: U(99) }]).kind, 'upcoming', 'another repeat\'s expense is not its first');
  // December logged and January skipped ahead, then December's expense deleted: as before 2.3.8
  assert.equal(repeatState(rent({ done_through: '2027-01', change: 'skip', change_month: '2027-01' }), '2026-12-25', []).kind, 'done');
});

test('its first expense moved months later: nothing is asked before it', () => {
  const r = rent({ day: 5, done_through: '2027-01' });
  const late = logged('2027-01', ME, { entry_date: '2027-03-05' });
  for (const day of ['2026-12-25', '2027-02-05', '2027-02-28']) {
    assert.deepEqual(repeatState(r, day, [late]), { kind: 'starts', month: day.slice(0, 7), entry: late, next: '2027-04-05' });
    assert.equal(skipMonth(r, day, [late]), null);
    assert.equal(changeFrom(r, day, [late]), '2027-04');
  }
  assert.equal(repeatState(r, '2027-01-25', [late]).kind, 'moved');
  assert.equal(repeatState(r, '2027-03-06', [late]).kind, 'logged');
  assert.equal(repeatState(r, '2027-04-05', [late]).kind, 'due');
  // set up ahead or not does not depend on where the reader is: only a month later than it was anywhere when it was added
  const soon = (created_at: string) => repeatState(r, '2027-02-05', [{ ...late, created_at }]).kind;
  assert.equal(soon('2026-12-31T09:59:59.000Z'), 'starts');
  assert.equal(soon('2026-12-31T10:00:00.000Z'), 'due');
  // one that has been going on is not held back by a month moved on
  const going = [logged('2026-12'), { ...late, id: U(31) }];
  assert.equal(repeatState(r, '2027-02-05', going).kind, 'due');
  assert.equal(skipMonth(r, '2027-02-05', going), '2027-02');
});

test('a month that is done or skipped does not "start" again from what was logged before', () => {
  const past = [logged('2026-10'), logged('2026-11', ME, { id: U(31) })];
  assert.equal(repeatState(rent({ done_through: '2026-12' }), '2026-12-03', past).kind, 'done');
  assert.equal(repeatState(rent({ done_through: '2026-12', change: 'skip', change_month: '2026-12' }), '2026-12-03', past).kind, 'skipped');
  // someone ahead in time has logged January already: still an old repeat
  assert.notEqual(repeatState(rent({ done_through: '2027-01' }), '2026-12-31', [...past, logged('2027-01', ME, { id: U(32) })]).kind, 'starts');
});

test('what its card, Edit and Stop say before it starts', () => {
  const r = rent({ day: 5, done_through: '2027-01' });
  const e = logged('2027-01', ME, { entry_date: '2027-01-05' });
  const s = repeatState(r, '2026-12-25', [e]);
  assert.ok(s.kind === 'starts');
  assert.deepEqual(repeatTag(s), { text: `Starts ${shortDate('2027-01-05')}`, tone: 'plain' });
  assert.equal(doneText(s, ME, () => 'Aarav'), `₹18,000 is added for ${shortDate('2027-01-05')}. Next on ${shortDate('2027-02-05')}.`);
  assert.equal(stopQuestion(r, s), `Stop repeating Rent? Every month already logged stays as it is. So does the expense added for ${shortDate('2027-01-05')}: whoever added it can delete it.`);
  assert.equal(stopQuestion(r, repeatState(r, '2027-01-25', [e])), 'Stop repeating Rent? Every month already logged stays as it is.');
  const note = (date: string, today = '2026-12-25') => moveNote(e, r, date, [e], today)?.text ?? null;
  assert.equal(note('2026-12-28'), 'It still counts for January 2027, and the months before that are not asked. To start sooner, delete it, stop repeating it and add it again.');
  assert.equal(note('2027-01-20'), null, 'the same month');
  assert.equal(note('2027-01-03'), null, 'an earlier day of it');
  assert.equal(note('2026-12-28', '2027-01-03'), null, 'January has come: paid early, as before');
  assert.match(note('2027-03-05')!, /counts as March/);
  assert.equal(monthIn('2027-01', '2026-12-25'), 'January 2027');
  assert.equal(monthIn('2026-12', '2026-12-25'), 'December');
});
