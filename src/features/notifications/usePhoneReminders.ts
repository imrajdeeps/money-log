import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../data/context.tsx';
import { reminderPrefs } from '../../data/phonePrefs.ts';
import { reminderPermission, setReminders } from '../../data/phoneReminders.ts';
import type { Permission } from '../../data/phoneReminders.ts';
import { isNativeApp } from '../../data/native.ts';
import { isoDate, parseTs } from '../../core/logic.ts';
import { daysAfter } from '../../core/cards.ts';
import { dueBills } from '../../core/cardView.ts';
import { DUE_LEAD_DAYS } from '../../core/notifications.ts';
import { noticeKindsShown } from '../../core/features.ts';
import { REMINDER_DAYS, kindsOn, plannedReminders, repeatsAhead } from '../../core/reminders.ts';
import type { Reminder } from '../../core/reminders.ts';

const clock = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// Each time Hisaab comes back to the screen (opened again from Recents or the icon), a new number: the day or the permission may
// have changed while it was away.
function useComingBack(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') setN((x) => x + 1); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return n;
}

/** Whether Hisaab may notify, asked again whenever it comes back to the screen. `asked` is bumped after the person answers. */
export function useReminderPermission(native: boolean, asked = 0): Permission | null {
  const back = useComingBack();
  const [perm, setPerm] = useState<Permission | null>(null);
  useEffect(() => {
    if (!native) return;
    let live = true;
    void reminderPermission().then((p) => { if (live) setPerm(p); });
    return () => { live = false; };
  }, [native, back, asked]);
  return perm;
}

// The Android app's reminders while it is closed (2.5.6, A3): worked out from what the phone holds, and set again (all of them) when
// the app opens or comes back, the data changes, or a setting does. Off, or not allowed: none are left set.
export function usePhoneReminders(native = isNativeApp()): void {
  const app = useApp();
  const prefs = reminderPrefs.use();
  const back = useComingBack();
  const perm = useReminderPermission(native);
  const { ready, entries, dueItems, recurring, cards, cardView, features } = app;

  const planned = useMemo((): Reminder[] | null => {
    if (!native || !ready || perm === null) return null; // not yet known: leave what is set alone
    if (!prefs.on || perm !== 'granted') return [];
    const now = new Date();
    const today = isoDate(now);
    const dueOn = noticeKindsShown(new Set(['due']), features).has('due'); // a part that is off reminds of nothing, as in the bell
    return plannedReminders({
      today,
      now: clock(now),
      dailyTime: prefs.time,
      loggedToday: entries.some((e) => isoDate(new Date(parseTs(e.created_at))) === today),
      kinds: kindsOn(prefs),
      amounts: prefs.amounts,
      dueItems: dueOn ? dueItems : [],
      bills: dueBills(cards, cardView, daysAfter(today, REMINDER_DAYS - 1 + DUE_LEAD_DAYS))
        .map((b) => ({ cardId: b.card.id, name: b.card.n, due: b.due, left: b.left })),
      repeats: repeatsAhead(Object.values(recurring), today),
    });
    // `back` is here on purpose: coming back to the screen works it out again (the day, the time gone)
  }, [native, ready, perm, prefs, entries, dueItems, recurring, cards, cardView, features, back]);

  // Set again only when the list itself changed (a sync that changed nothing leaves the reminders alone).
  const key = planned === null ? null : JSON.stringify(planned);
  useEffect(() => {
    if (key === null) return;
    void setReminders(JSON.parse(key) as Reminder[]);
  }, [key]);
}
