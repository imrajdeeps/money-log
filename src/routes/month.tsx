import { createFileRoute } from '@tanstack/react-router';
import { GROUPS } from '../core/logic.ts';
import { monthInAddress } from '../core/monthAddress.ts';
import type { Group } from '../core/logic.ts';

// The Month page: everything, or just one group's categories (?g=Saving); another month than this one is in the address too (?m=2026-12),
// so a refresh stays on it. Drawn by the shell; see __root.tsx.
export const Route = createFileRoute('/month')({
  validateSearch: (search: Record<string, unknown>): { g?: Group; m?: string } => {
    const g = GROUPS.find((x) => x === search.g);
    const m = monthInAddress(search.m);
    return { ...(g ? { g } : {}), ...(m ? { m } : {}) };
  },
});
