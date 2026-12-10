// 2.5.2: renaming a category the person added, or merging it into another (docs/prd-rename-category.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCategory, categoryList, checkRename, MAX_ITEMS, renameInMine, setBudget } from '../../src/core/categories.ts';
import type { Mine } from '../../src/core/categories.ts';
import { addCard } from '../../src/core/cards.ts';
import type { Cards } from '../../src/core/cards.ts';
import { NO_SETTINGS, settingsField, settingsOf } from '../../src/core/accounts.ts';
import type { AccountSettings } from '../../src/core/accounts.ts';
import type { Goal, Goals, WorthItem } from '../../src/core/goals.ts';
import { goalProgress } from '../../src/core/goals.ts';
import type { Recurring } from '../../src/core/recurring.ts';
import { canRename, paymentsToMove, planRename, renameCards, renameGoals, renameRecurring, renamedPayment } from '../../src/core/renameCategory.ts';
import type { RenameData } from '../../src/core/renameCategory.ts';
import { makeEntry } from '../../src/core/logic.ts';
import type { Entry } from '../../src/core/logic.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = U(900);
const T0 = '2026-12-01T10:00:00.000Z';
const NOW = '2026-12-10T10:00:00.000Z';

function withOwn(...names: [string, number][]): Mine {
  let m: Mine = {};
  for (const [n, b] of names) {
    const r = addCategory(m, categoryList(m), n, 'Spending', T0);
    if (!r.ok) throw new Error(r.error);
    m = setBudget(r.mine, categoryList(r.mine).find((c) => c.name === n)!, b, T0);
  }
  return m;
}
let n = 0;
const pay = (category: string, over: Partial<Entry> = {}): Entry => ({ ...makeEntry({ amount: 500, category, method: 'UPI', note: '', date: '2026-12-05' }, T0, U(100 + ++n)), owner_id: ME, ...over });
const card = (cats: string[], id = U(1)): Cards => {
  const r = addCard({}, { name: 'Bank card', kind: 'c', statementDay: 25, dueDay: 15, owed: 0, bill: 0, billToday: false, logged: true, account: null, cats, main: true }, '2026-12-01', T0, id);
  if (!r.ok) throw new Error(r.error);
  return r.cards;
};
const account = (id: string, cat: string[]): WorthItem => ({
  id, k: 'w', n: 'Fund', s: 'a', c: 'invest', a: 1000, d: '2026-11-01', p: null, pd: '', e: 0, r: 0, x: 0, t: T0, w: settingsField({ ...NO_SETTINGS, cat } as AccountSettings),
});
const goal = (c: string): Goal => ({ id: U(50), k: 'g', n: 'Marathon', a: 10000, d: '2027-06-01', s: 0, c, b: '2026-12-01', x: 0, t: T0 });
const data = (over: Partial<RenameData> = {}): RenameData => ({ mine: withOwn(['Gym', 2000]), cards: {}, goals: {}, recurring: {}, entries: [], me: ME, ...over });

test('a new name: the category, its budget and group move, and the old name is removed with no budget', () => {
  const mine = withOwn(['Gym', 2000]);
  const c = checkRename(mine, 'Gym', ' Fitness ');
  assert.ok(c.ok);
  assert.equal(c.kind, 'rename');
  assert.equal(c.to, 'Fitness');
  const next = renameInMine(mine, c, NOW);
  const list = categoryList(next);
  assert.deepEqual(list.filter((x) => x.source === 'mine').map((x) => [x.name, x.budget, x.group]), [['Fitness', 2000, 'Spending']]);
  assert.equal(next.gym!.x, 1);
  assert.equal(next.gym!.b, 0, 'a device that still has Gym cannot count its budget twice');
});

test('built-in categories, removed ones and unknown names cannot be renamed', () => {
  const mine = withOwn(['Gym', 0]);
  assert.equal(checkRename(mine, 'Rent', 'Home').ok, false);
  assert.equal(checkRename(mine, 'Nothing', 'Home').ok, false);
  const r = checkRename(mine, 'Gym', 'Fitness');
  assert.ok(r.ok);
  const after = renameInMine(mine, r, NOW);
  assert.equal(checkRename(after, 'Gym', 'Again').ok, false, 'removed now');
});

test('a bad or unchanged name is refused with the reason', () => {
  const mine = withOwn(['Gym', 0]);
  assert.equal(checkRename(mine, 'Gym', '   ').ok, false);
  assert.equal(checkRename(mine, 'Gym', 'x'.repeat(61)).ok, false);
  assert.equal(checkRename(mine, 'Gym', 'Gym').ok, false);
});

test('letters only: just the spelling changes, nothing is removed and no payment moves', () => {
  const p = planRename(data({ mine: withOwn(['gym', 500]), entries: [pay('gym')] }), 'gym', 'Gym');
  assert.ok(p.ok);
  assert.equal(p.kind, 'spelling');
  assert.deepEqual(p.payments, []);
  const next = renameInMine(withOwn(['gym', 500]), p, NOW);
  assert.deepEqual(categoryList(next).filter((x) => x.source === 'mine').map((x) => [x.name, x.budget]), [['Gym', 500]]);
});

test('into one of the person\'s own categories: a merge, budgets added', () => {
  const mine = withOwn(['Gym', 2000], ['Wellness', 1500]);
  const c = checkRename(mine, 'Gym', 'wellness');
  assert.ok(c.ok);
  assert.equal(c.kind, 'merge');
  assert.equal(c.to, 'Wellness');
  assert.equal(c.budget, 3500);
  const list = categoryList(renameInMine(mine, c, NOW)).filter((x) => x.source === 'mine');
  assert.deepEqual(list.map((x) => [x.name, x.budget]), [['Wellness', 3500]]);
});

test('a merged budget is capped at the most that can be kept', () => {
  const mine = withOwn(['Gym', 600_000_000], ['Wellness', 600_000_000]);
  const c = checkRename(mine, 'Gym', 'Wellness');
  assert.ok(c.ok);
  assert.ok(c.budget < 1e9);
});

test('into a built-in category: a merge that takes the built-in\'s own name and group', () => {
  const mine = withOwn(['Piggy bank', 0]);
  const c = checkRename(mine, 'Piggy bank', 'savings');
  assert.ok(c.ok);
  assert.equal(c.kind, 'merge');
  assert.equal(c.to, 'Savings');
  assert.equal(c.toGroup, 'Saving');
});

test('a removed built-in\'s name brings it back, under its own spelling and group', () => {
  let mine = withOwn(['Piggy bank', 1000]);
  mine = { ...mine, savings: { n: 'Savings', g: 'Saving', b: 0, x: 1, t: T0 } };
  const c = checkRename(mine, 'Piggy bank', 'savings');
  assert.ok(c.ok);
  assert.equal(c.kind, 'rename');
  assert.equal(c.to, 'Savings');
  const next = renameInMine(mine, c, NOW);
  assert.deepEqual(categoryList(next).find((x) => x.name === 'Savings'), { name: 'Savings', group: 'Saving', source: 'builtin', budget: 1000 });
});

test('no rename past the limit of kept items', () => {
  const mine: Mine = withOwn(['Gym', 0]);
  for (let i = 0; Object.keys(mine).length < MAX_ITEMS; i++) mine[`gone ${i}`] = { n: `Gone ${i}`, g: 'Spending', b: 0, x: 1, t: T0 };
  assert.equal(checkRename(mine, 'Gym', 'Fitness').ok, false);
});

test('which payments move: own, outside groups, spending, any spelling, deleted ones too', () => {
  const mine = pay('Gym');
  const lower = pay('gym');
  const deleted = pay('Gym', { deleted_at: T0 });
  const share = pay('Gym', { share_of: U(70) });
  const group = pay('Gym', { group_id: U(60), paid_by: ME, shares: { [ME]: 500 } });
  const income = pay('Gym', { kind: 'in' });
  const friend = pay('Gym', { owner_id: U(901) });
  const other = pay('Rent');
  const moved = paymentsToMove([mine, lower, deleted, share, group, income, friend, other], ME, 'Gym');
  assert.deepEqual(moved.map((e) => e.id), [mine.id, lower.id, deleted.id, share.id]);
  const p = planRename(data({ entries: [mine, lower, deleted, share, group, income, friend, other] }), 'Gym', 'Fitness');
  assert.ok(p.ok);
  assert.equal(p.shown, 3, 'the count shown leaves out deleted ones');
  const edited = renamedPayment(mine, 'Fitness', NOW);
  assert.equal(edited.category, 'Fitness');
  assert.equal(edited.dirty, 1);
  assert.ok(edited.updated_at > mine.updated_at);
});

test('repeats in the category get the new name; others and removed ones stay', () => {
  const base = { a: 100, d: 5, m: null, n: '', x: 0 as const, t: T0, l: '' };
  const items: Recurring = { [U(1)]: { id: U(1), c: 'Gym', ...base }, [U(2)]: { id: U(2), c: 'Rent', ...base }, [U(3)]: { id: U(3), c: 'gym', ...base, x: 1 } };
  const p = planRename(data({ recurring: items }), 'Gym', 'Fitness');
  assert.ok(p.ok);
  assert.equal(p.repeats, 1);
  const out = renameRecurring(items, 'Gym', 'Fitness', NOW);
  assert.equal(out[U(1)]!.c, 'Fitness');
  assert.equal(out[U(2)], items[U(2)]);
  assert.equal(out[U(1)]!.t, NOW);
});

test('a card whose bill is logged under it gets the new name, once', () => {
  const cards = card(['Gym', 'Wellness']);
  const out = renameCards(cards, 'Gym', 'Fitness', NOW);
  assert.deepEqual((out[U(1)] as { cats: string[] }).cats, ['Fitness', 'Wellness']);
  const merged = renameCards(cards, 'Gym', 'wellness', NOW);
  assert.deepEqual((merged[U(1)] as { cats: string[] }).cats, ['wellness']);
});

test('goals and net worth accounts follow the name, so progress and routing stay the same', () => {
  const goals: Goals = { [U(50)]: goal('Gym'), [U(40)]: account(U(40), ['Gym', 'SIP']) };
  const entries = [pay('Gym')];
  const before = goalProgress(goals[U(50)] as Goal, goals, entries, '2026-12-10').saved;
  const out = renameGoals(goals, 'Gym', 'Fitness', NOW);
  const after = goalProgress(out[U(50)] as Goal, out, entries.map((e) => renamedPayment(e, 'Fitness', NOW)), '2026-12-10').saved;
  assert.equal(before, 500);
  assert.equal(after, before);
  assert.deepEqual(settingsOf(out[U(40)] as WorthItem)!.cat, ['Fitness', 'SIP']);
});

test('a merge that would change what payments are is refused', () => {
  const mine = withOwn(['Gym', 0], ['Wellness', 0]);
  assert.equal(planRename(data({ mine, cards: card(['Gym']) }), 'Gym', 'Wellness').ok, false, 'one is a card bill');
  assert.equal(planRename(data({ mine, goals: { [U(40)]: account(U(40), ['Wellness']) } }), 'Gym', 'Wellness').ok, false, 'one goes into an account');
  assert.equal(planRename(data({ mine, cards: card(['Gym', 'Wellness']) }), 'Gym', 'Wellness').ok, true, 'both the same card');
  assert.equal(planRename(data({ mine }), 'Gym', 'Credit card bill').ok, false, 'never into the bill category');
  assert.equal(planRename(data({ mine, cards: card(['Gym']) }), 'Gym', 'Fitness').ok, true, 'a plain rename keeps its card');
});

// ---------------------------------------------------------------- found in review
test('the category card bills are logged under cannot be renamed (its letters can change)', () => {
  const mine = withOwn(['Credit card bill', 0]);
  const p = planRename(data({ mine, cards: card([]) }), 'Credit card bill', 'Card payments');
  assert.equal(p.ok, false);
  assert.equal(canRename('Credit card bill', 'mine'), false);
  assert.equal(canRename('Gym', 'mine'), true);
  assert.equal(canRename('Rent', 'builtin'), false);
});

test('a name a card or an account still holds (removed from the pickers) counts as a merge for the check', () => {
  const mine: Mine = { ...withOwn(['Gym', 0]), 'amex bill': { n: 'Amex bill', g: 'Spending', b: 0, x: 1, t: T0 } };
  const cards = { ...card(['Gym'], U(1)), ...card(['Amex bill'], U(2)) };
  assert.equal(planRename(data({ mine, cards }), 'Gym', 'Amex bill').ok, false, 'two cards would hold one name');
  assert.equal(planRename(data({ mine, goals: { [U(40)]: account(U(40), ['Amex bill']) } }), 'Gym', 'Amex bill').ok, false, 'spending would become money into an account');
  assert.equal(planRename(data({ mine, cards: card(['Gym']) }), 'Gym', 'Fitness').ok, true, 'a name nobody holds is fine');
});

test('a merge into a built-in with no item yet keeps to the item limit', () => {
  const mine: Mine = withOwn(['Gym', 0]);
  for (let i = 0; Object.keys(mine).length < MAX_ITEMS; i++) mine[`gone ${i}`] = { n: `Gone ${i}`, g: 'Spending', b: 0, x: 1, t: T0 };
  assert.equal(checkRename(mine, 'Gym', 'Groceries').ok, false);
});

test('the plan counts the goals that follow the category', () => {
  const p = planRename(data({ goals: { [U(50)]: goal('Gym') } }), 'Gym', 'Fitness');
  assert.ok(p.ok);
  assert.equal(p.goals, 1);
});
