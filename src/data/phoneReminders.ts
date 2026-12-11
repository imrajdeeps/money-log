// The Android app's reminders (2.5.6, Android A3): the page's side of @capacitor/local-notifications. Android keeps them and shows
// them while Hisaab is closed, and sets them again after the phone restarts. Which reminders, and their words, come from
// core/reminders.ts. Only inside the Android app; the website never calls this.
import { LocalNotifications } from '@capacitor/local-notifications';
import type { PermissionState } from '@capacitor/core';
import { readTarget } from '../core/reminders.ts';
import type { Reminder, ReminderTarget } from '../core/reminders.ts';
import { tr } from '../core/i18n.ts';

export type Permission = 'granted' | 'denied' | 'prompt';
const CHANNEL = 'reminders';

function permissionOf(state: PermissionState): Permission {
  if (state === 'granted') return 'granted';
  return state === 'denied' ? 'denied' : 'prompt';
}

/** Whether Hisaab may show notifications (Android 13 on asks; older ones allow it unless turned off in Android's settings). */
export async function reminderPermission(): Promise<Permission> {
  try { return permissionOf((await LocalNotifications.checkPermissions()).display); } catch { return 'denied'; }
}

/** Asks Android (it shows its own question once; after a refusal it answers at once). */
export async function askReminderPermission(): Promise<Permission> {
  try { return permissionOf((await LocalNotifications.requestPermissions()).display); } catch { return 'denied'; }
}

// Android 8 on files every notification under a channel the person can mute in Android's settings. Its name follows the app's
// language at the time it is made. Private: on a lock screen set to hide sensitive content, only "Hisaab" shows.
let channelMade = false;
async function makeChannel(): Promise<void> {
  if (channelMade) return;
  await LocalNotifications.createChannel({ id: CHANNEL, name: tr('Reminders'), description: tr('Bills, due items, repeats and the daily nudge'), importance: 3, visibility: 0 });
  channelMade = true;
}

// A day and a time on the phone's own clock.
function localTime(day: string, time: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min);
}

let queue: Promise<void> = Promise.resolve();

/**
 * Cancels every reminder Hisaab set and sets these instead (an empty list cancels them all). Calls run one after another, so a
 * quick second change never leaves the first one's reminders behind. Never throws.
 */
export function setReminders(list: readonly Reminder[]): Promise<void> {
  queue = queue.then(async () => {
    try {
      const pending = (await LocalNotifications.getPending()).notifications;
      if (pending.length > 0) await LocalNotifications.cancel({ notifications: pending.map((n) => ({ id: n.id })) });
      if (list.length === 0) return;
      await makeChannel();
      await LocalNotifications.schedule({
        notifications: list.map((r) => ({
          id: r.id, title: r.title, body: r.body, channelId: CHANNEL, autoCancel: true,
          isExactNotification: false, // inexact on purpose: otherwise the package opens Android's "Alarms & reminders" screen to ask
          schedule: { at: localTime(r.day, r.time), allowWhileIdle: true },
          extra: { open: r.open },
        })),
      });
    } catch { /* not allowed, or Android refused: the next change tries again */ }
  });
  return queue;
}

/** Calls `on` with where each tapped reminder goes, the one that opened the app included (Android keeps it until asked). */
export function listenReminderTaps(on: (to: ReminderTarget) => void): () => void {
  const handle = LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
    const to = readTarget((a.notification.extra as { open?: unknown } | undefined)?.open);
    if (to) on(to);
  });
  return () => { void handle.then((h) => h.remove()).catch(() => undefined); };
}
