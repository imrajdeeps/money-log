import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ON, chosenFeatures, featuresOn, lastTab, noticeKindsShown, setFeature } from '../../src/core/features.ts';
import { FEATURES_ID, cleanGoals, mergeGoals, sameGoals } from '../../src/core/goals.ts';
import type { Goals } from '../../src/core/goals.ts';
import { NOTICE_KINDS } from '../../src/core/noticeKinds.ts';

const T1 = '2026-11-27T10:00:00.000Z';
const T2 = '2026-11-27T11:00:00.000Z';

test('an account starts with Plan and Net worth off, Udhaar and Insights on', () => {
  assert.deepEqual([...featuresOn({})].sort(), ['insights', 'udhaar']);
  assert.deepEqual([...DEFAULT_ON], ['udhaar', 'insights']);
});

test('turning parts on and off keeps one item, in a fixed order', () => {
  let items: Goals = setFeature({}, 'plan', true, T1);
  items = setFeature(items, 'worth', true, T2);
  assert.deepEqual(Object.keys(items), [FEATURES_ID]);
  assert.deepEqual(items[FEATURES_ID], { id: FEATURES_ID, k: 'f', on: ['plan', 'worth', 'udhaar', 'insights'], x: 0, t: T2 });
  items = setFeature(items, 'udhaar', false, T2);
  assert.deepEqual([...featuresOn(items)].sort(), ['due', 'goals', 'insights', 'plan', 'worth'], 'goals and the due list are on unless turned off (2.5)');
});

test('Net worth lives inside Plan: with Plan off it does not show, and comes back with Plan', () => {
  let items = setFeature(setFeature({}, 'plan', true, T1), 'worth', true, T1);
  items = setFeature(items, 'plan', false, T2);
  assert.ok(chosenFeatures(items).has('worth'), 'the choice is kept');
  assert.ok(!featuresOn(items).has('worth'), 'but it does not show');
  items = setFeature(items, 'plan', true, T2);
  assert.ok(featuresOn(items).has('worth'));
});

test('switching a part to what it already is changes nothing once there is an item', () => {
  const items = setFeature({}, 'plan', true, T1);
  assert.equal(setFeature(items, 'plan', true, T2), items);
  const first = setFeature({}, 'udhaar', true, T1);
  assert.ok(first[FEATURES_ID], 'the first change writes the item even when it matches the defaults');
});

test('the item survives the cleaner and merges by its latest change, like the other settings', () => {
  const a = setFeature({}, 'plan', true, T1);
  const b = setFeature({}, 'insights', false, T2);
  assert.deepEqual(cleanGoals(JSON.parse(JSON.stringify(a))), a);
  const merged = mergeGoals(a, b);
  assert.deepEqual([...featuresOn(merged)], ['udhaar'], 'the later change wins');
  assert.ok(sameGoals(a, cleanGoals(JSON.parse(JSON.stringify(a)))));
  assert.ok(!sameGoals(a, b));
});

test('the cleaner refuses a wrong id, junk and a second item, and keeps a part a newer version added', () => {
  assert.deepEqual(cleanGoals({ [FEATURES_ID]: { id: FEATURES_ID, k: 'f', on: ['plan', 'Not A Name!'], x: 0, t: T1 } }), {});
  assert.deepEqual(cleanGoals({ [FEATURES_ID]: { id: FEATURES_ID, k: 'f', on: ['plan', 7], x: 0, t: T1 } }), {});
  const newer = cleanGoals({ [FEATURES_ID]: { id: FEATURES_ID, k: 'f', on: ['repeats', 'plan'], x: 0, t: T1 } });
  assert.deepEqual(newer[FEATURES_ID], { id: FEATURES_ID, k: 'f', on: ['plan', 'repeats'], x: 0, t: T1 }, 'an unknown part is kept, known ones first');
  assert.deepEqual([...featuresOn(newer)].sort(), ['due', 'goals', 'plan'], 'and only the known ones act (goals and due: on unless off)');
  const flipped = setFeature(newer, 'udhaar', true, T1);
  assert.deepEqual(flipped[FEATURES_ID] && (flipped[FEATURES_ID] as { on: string[] }).on, ['plan', 'udhaar', 'repeats'], 'switching a part here keeps the newer one on');
  const otherId = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(cleanGoals({ [otherId]: { id: otherId, k: 'f', on: ['plan'], x: 0, t: T1 } }), {});
  const dup = cleanGoals({ [FEATURES_ID]: { id: FEATURES_ID, k: 'f', on: ['worth', 'plan', 'plan'], x: 0, t: T1 } });
  assert.deepEqual(dup[FEATURES_ID], { id: FEATURES_ID, k: 'f', on: ['plan', 'worth'], x: 0, t: T1 });
});

test('a part that is off takes its notes off the bell', () => {
  const all = new Set(NOTICE_KINDS);
  const shown = noticeKindsShown(all, featuresOn({}));
  for (const k of ['due', 'goal', 'networth'] as const) assert.ok(!shown.has(k), k);
  assert.ok(shown.has('group') && shown.has('budget'));
  const withPlan = noticeKindsShown(all, featuresOn(setFeature({}, 'plan', true, T1)));
  assert.ok(withPlan.has('due') && withPlan.has('goal') && !withPlan.has('networth'));
});

test('the bottom bar ends with Plan, else Udhaar, else All payments', () => {
  assert.equal(lastTab(new Set(['plan', 'udhaar'])), 'plan');
  assert.equal(lastTab(new Set(['udhaar'])), 'udhaar');
  assert.equal(lastTab(new Set()), 'payments');
});

test('a change from a device whose clock is behind still wins over the change it replaces', () => {
  const ahead = setFeature({}, 'plan', true, '2026-11-27T10:05:00.000Z'); // a phone 5 minutes fast
  const later = setFeature(ahead, 'plan', false, '2026-11-27T10:02:00.000Z'); // the laptop, after it
  assert.ok(later[FEATURES_ID]!.t > ahead[FEATURES_ID]!.t);
  assert.deepEqual([...featuresOn(mergeGoals(ahead, later))].includes('plan'), false);
});

test('2.4.1: a later version marks net worth as kept by it; the mark survives a change of parts on this version', async () => {
  const { WORTH_LOCK, worthLocked, setFeature: set } = await import('../../src/core/features.ts');
  const { FEATURES_ID } = await import('../../src/core/goals.ts');
  const marked = { [FEATURES_ID]: { id: FEATURES_ID, k: 'f' as const, on: ['plan', 'worth', WORTH_LOCK], x: 0 as const, t: '2026-12-02T10:00:00.000Z' } };
  assert.equal(worthLocked({}), false);
  assert.equal(worthLocked(marked), true);
  assert.equal(worthLocked(set(marked, 'insights', true, '2026-12-03T10:00:00.000Z')), true, 'switching another part on keeps it');
});

test('2.5: goals and the due list are tabs of Plan, on unless turned off, kept as no-goals / no-due', async () => {
  const { setFeature: set, featuresOn: on, chosenFeatures: chosen } = await import('../../src/core/features.ts');
  assert.ok(on({}).size === 2 && !on({}).has('goals'), 'with Plan off by default there is no tab at all');
  const before = { [FEATURES_ID]: { id: FEATURES_ID, k: 'f' as const, on: ['plan', 'worth', 'udhaar'], x: 0 as const, t: T1 } }; // chosen before 2.5
  assert.ok(on(before).has('goals') && on(before).has('due'), 'an account that chose its parts before 2.5 keeps both');
  const noDue = set(before, 'due', false, T2);
  assert.deepEqual((noDue[FEATURES_ID] as { on: string[] }).on, ['plan', 'worth', 'udhaar', 'no-due'], 'off is written as no-due; goals is not written at all');
  assert.ok(!on(noDue).has('due') && on(noDue).has('goals'));
  const back = set(noDue, 'due', true, T2);
  assert.deepEqual((back[FEATURES_ID] as { on: string[] }).on, ['plan', 'worth', 'udhaar']);
  const planOff = set(noDue, 'plan', false, T2);
  assert.ok(!on(planOff).has('goals') && chosen(planOff).has('goals'), 'off with Plan, the choice kept');
  // a device on 2.4 switching another part keeps no-due (it keeps names it does not know), and reading "goals" written by nobody is fine
  const older = { [FEATURES_ID]: { id: FEATURES_ID, k: 'f' as const, on: ['plan', 'insights', 'no-due'], x: 0 as const, t: T2 } };
  assert.ok(!on(older).has('due'));
});
