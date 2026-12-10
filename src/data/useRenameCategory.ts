// Renaming one of the person's own categories, or merging it into another (version 2.5.2; docs/prd-rename-category.md). The plan is worked
// out again from what is stored after one sync, then each part is written in its own storage transaction: payments first and the category
// list last, so a rename cut short leaves the old category in place and can simply be done again.
import { useCallback } from 'react';
import type { RefObject } from 'react';
import { checkRename, renameInMine } from '../core/categories.ts';
import type { Mine } from '../core/categories.ts';
import type { Cards } from '../core/cards.ts';
import type { Goals } from '../core/goals.ts';
import type { Recurring } from '../core/recurring.ts';
import { catKey } from '../core/logic.ts';
import type { Entry } from '../core/logic.ts';
import { planRename, renameCards, renameGoals, renameRecurring, renamedPayment } from '../core/renameCategory.ts';
import type { RenamePlan, RenameReady } from '../core/renameCategory.ts';
import { tr } from '../core/i18n.ts';
import type { Engine } from './appApi.ts';
import type { CardsBlock, GoalsBlock, MineBlock, RecurBlock } from './sync.ts';

const SYNC_WAIT_MS = 8000; // the sync before a rename: long enough for a normal one, never a reason to hang

async function syncAWhile(e: Engine): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<void>((resolve) => { timer = setTimeout(resolve, SYNC_WAIT_MS); });
  try {
    await Promise.race([e.sync.sync().catch(() => undefined), wait]);
  } finally {
    clearTimeout(timer);
  }
}

// The person agreed to what the preview said; after syncing it must still be the same kind of change, to the same name and group.
const sameChange = (a: RenameReady, b: RenameReady): boolean => a.kind === b.kind && a.to === b.to && a.toGroup === b.toGroup;

export interface RenameState { mine: Mine; cards: Cards; goals: Goals; recurring: Recurring; entries: readonly Entry[]; me: string | null }

// Change one block's items, writing only when something changed.
async function changeItems<T>(e: Engine, key: string, f: (items: T) => T): Promise<void> {
  await e.store.mutateMeta<{ items: T; dirty?: 1 }>(key, (cur) => {
    const before = cur?.items ?? ({} as T);
    const next = f(before);
    return next === before ? undefined : { ...cur, items: next, dirty: 1 };
  });
}

export function useRenameCategory(engRef: RefObject<Engine | null>, state: RenameState, afterChange: () => Promise<void>) {
  /** What renaming would move, from what is on screen now (for the question before it is done). */
  const previewRename = useCallback((from: string, to: string): RenamePlan => planRename(state, from, to), [state]);

  /** Do it: sync once, work the plan out again from what is stored, then write each part. */
  const renameCategory = useCallback(async (from: string, to: string, agreed: RenameReady): Promise<RenamePlan> => {
    const e = engRef.current;
    if (!e) return { ok: false, error: tr('The app is still starting.') };
    if (navigator.onLine) await syncAWhile(e);
    const [entries, mn, cd, gl, rc, owner] = await Promise.all([
      e.store.allEntries(),
      e.store.getMeta<MineBlock>('mine'),
      e.store.getMeta<CardsBlock>('cards'),
      e.store.getMeta<GoalsBlock>('goals'),
      e.store.getMeta<RecurBlock>('recurring'),
      e.store.getMeta<string>('localOwner'),
    ]);
    const plan = planRename({ mine: mn?.items ?? {}, cards: cd?.items ?? {}, goals: gl?.items ?? {}, recurring: rc?.items ?? {}, entries, me: owner ?? null }, from, to);
    if (!plan.ok) return plan;
    if (!sameChange(plan, agreed)) return { ok: false, error: tr('This changed after syncing with your other devices. Check it again.'), again: plan };
    const nowIso = new Date().toISOString();
    if (plan.kind !== 'spelling') {
      const k = catKey(plan.from);
      if (plan.payments.length) await e.store.mutateEntries(plan.payments, (cur) => (cur && catKey(cur.category) === k ? renamedPayment(cur, plan.to, nowIso) : undefined));
      await changeItems<Recurring>(e, 'recurring', (items) => renameRecurring(items, plan.from, plan.to, nowIso));
      await changeItems<Cards>(e, 'cards', (items) => renameCards(items, plan.from, plan.to, nowIso));
      await changeItems<Goals>(e, 'goals', (items) => renameGoals(items, plan.from, plan.to, nowIso));
    }
    await changeItems<Mine>(e, 'mine', (items) => {
      const c = checkRename(items, from, to);
      return c.ok ? renameInMine(items, c, nowIso) : items;
    });
    await afterChange();
    return plan;
  }, [engRef, afterChange]);

  return { previewRename, renameCategory };
}
