// Renaming one of the person's own categories, or merging it into another (version 2.5.2; docs/prd-rename-category.md): the preview from
// what is on screen, then one sync and the writing (renameStore.ts).
import { useCallback } from 'react';
import type { RefObject } from 'react';
import type { Mine } from '../core/categories.ts';
import type { Cards } from '../core/cards.ts';
import type { Goals } from '../core/goals.ts';
import type { Recurring } from '../core/recurring.ts';
import type { Entry } from '../core/logic.ts';
import { planRename } from '../core/renameCategory.ts';
import type { RenamePlan, RenameReady } from '../core/renameCategory.ts';
import { tr } from '../core/i18n.ts';
import type { Engine } from './appApi.ts';
import { renameInStore } from './renameStore.ts';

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

export interface RenameState { mine: Mine; cards: Cards; goals: Goals; recurring: Recurring; entries: readonly Entry[]; me: string | null }

export function useRenameCategory(engRef: RefObject<Engine | null>, state: RenameState, afterChange: () => Promise<void>) {
  /** What renaming would move, from what is on screen now (for the question before it is done). */
  const previewRename = useCallback((from: string, to: string): RenamePlan => planRename(state, from, to), [state]);

  /** Do it: sync once, then work it out again from what is stored and write each part. */
  const renameCategory = useCallback(async (from: string, to: string, agreed: RenameReady): Promise<RenamePlan> => {
    const e = engRef.current;
    if (!e) return { ok: false, error: tr('The app is still starting.') };
    if (navigator.onLine) await syncAWhile(e);
    const plan = await renameInStore(e.store, from, to, agreed, new Date().toISOString());
    if (plan.ok) await afterChange();
    return plan;
  }, [engRef, afterChange]);

  return { previewRename, renameCategory };
}
