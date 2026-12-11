// The writing half of a rename (version 2.5.2; docs/prd-rename-category.md), apart from the screen so the sync tests run the same code. The
// plan is worked out again from what is stored, then each part is written in its own storage transaction: payments first and the category
// list last, so a rename cut short leaves the old category in place and can simply be done again.
import { checkRename, renameInMine } from '../core/categories.ts';
import type { Mine } from '../core/categories.ts';
import type { Cards } from '../core/cards.ts';
import type { Goals } from '../core/goals.ts';
import type { Recurring } from '../core/recurring.ts';
import { catKey } from '../core/logic.ts';
import { planRename, renameCards, renameGoals, renameRecurring, renamedPayment } from '../core/renameCategory.ts';
import type { RenamePlan, RenameReady } from '../core/renameCategory.ts';
import { tr } from '../core/i18n.ts';
import type { Store } from './store.ts';
import type { CardsBlock, GoalsBlock, MineBlock, RecurBlock } from './sync.ts';

// The person agreed to what the preview said; worked out again it must still be the same kind of change, to the same name and group.
const sameChange = (a: RenameReady, b: RenameReady): boolean => a.kind === b.kind && a.to === b.to && a.toGroup === b.toGroup;

// Change one block's items, writing only when something changed.
async function changeItems<T>(store: Store, key: string, f: (items: T) => T): Promise<void> {
  await store.mutateMeta<{ items: T; dirty?: 1 }>(key, (cur) => {
    const before = cur?.items ?? ({} as T);
    const next = f(before);
    return next === before ? undefined : { ...cur, items: next, dirty: 1 };
  });
}

/** Rename `from` to `to` in what this device keeps, if it is still the change the person agreed to. */
export async function renameInStore(store: Store, from: string, to: string, agreed: RenameReady, nowIso: string): Promise<RenamePlan> {
  const [entries, mn, cd, gl, rc, owner] = await Promise.all([
    store.allEntries(),
    store.getMeta<MineBlock>('mine'),
    store.getMeta<CardsBlock>('cards'),
    store.getMeta<GoalsBlock>('goals'),
    store.getMeta<RecurBlock>('recurring'),
    store.getMeta<string>('localOwner'),
  ]);
  const plan = planRename({ mine: mn?.items ?? {}, cards: cd?.items ?? {}, goals: gl?.items ?? {}, recurring: rc?.items ?? {}, entries, me: owner ?? null }, from, to);
  if (!plan.ok) return plan;
  if (!sameChange(plan, agreed)) return { ok: false, error: tr('This changed after syncing with your other devices. Check it again.'), again: plan };
  if (plan.kind !== 'spelling') {
    const k = catKey(plan.from);
    if (plan.payments.length) await store.mutateEntries(plan.payments, (cur) => (cur && catKey(cur.category) === k ? renamedPayment(cur, plan.to, nowIso) : undefined));
    await changeItems<Recurring>(store, 'recurring', (items) => renameRecurring(items, plan.from, plan.to, nowIso));
    await changeItems<Cards>(store, 'cards', (items) => renameCards(items, plan.from, plan.to, nowIso));
    await changeItems<Goals>(store, 'goals', (items) => renameGoals(items, plan.from, plan.to, nowIso));
  }
  await changeItems<Mine>(store, 'mine', (items) => {
    const c = checkRename(items, from, to);
    return c.ok ? renameInMine(items, c, nowIso) : items;
  });
  return plan;
}
