import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../data/context.tsx';
import type { CircleMember } from '../../core/circle.ts';
import type { SharedUdhaar } from '../../core/sharedUdhaar.ts';
import { tr } from '../../core/i18n.ts';

export interface SharedUdhaarState { available: boolean; loaded: boolean; shared: SharedUdhaar[]; circle: CircleMember[]; problem: string; reload: () => Promise<void> } // loaded: read at least once

// Why the shared entries could not be read, in words (offline, or the database has no 2.0 yet).
function loadProblem(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m === 'No connection' ? tr('You are offline. Entries shared with your Circle show when you are back online.') : tr('Shared entries are not available yet: {0}', m);
}

// What the server holds for Udhaar (version 2.0): the entries shared with your Circle and your Circle itself (to pick people from).
// Signed out, there is nothing to read: every entry is private then.
export function useSharedUdhaar(opts: { circle?: boolean; enabled?: boolean } = {}): SharedUdhaarState {
  const app = useApp();
  const withCircle = opts.circle !== false;
  const available = app.syncEnabled && app.sync.mode !== 'signedout' && !!app.me && opts.enabled !== false;
  const [shared, setShared] = useState<SharedUdhaar[]>([]);
  const [circle, setCircle] = useState<CircleMember[]>([]);
  const [problem, setProblem] = useState('');
  const [loaded, setLoaded] = useState(false);
  // 2.5: only what the call needs (app itself changes with every sync step and toast, which re-read it each time)
  const load = app.sharedUdhaar.load;
  const loadCircle = app.circle;
  const reload = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([load(), withCircle ? loadCircle().catch(() => [] as CircleMember[]) : Promise.resolve([] as CircleMember[])]);
      setShared(s);
      setCircle(c);
      setProblem('');
      setLoaded(true);
    } catch (e) {
      setProblem(loadProblem(e));
    }
  }, [load, loadCircle, withCircle]);
  const lastSync = app.sync.lastSync; // read again after each sync, so what changed on another device shows
  useEffect(() => {
    if (available) void reload();
    else { setShared([]); setCircle([]); setLoaded(false); } // signed out (or another account): nothing of the last one stays
  }, [available, reload, lastSync, app.me]);
  return { available, loaded, shared, circle, problem, reload };
}
