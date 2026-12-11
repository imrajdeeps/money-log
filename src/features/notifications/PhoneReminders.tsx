import { reminderPrefs } from '../../data/phonePrefs.ts';
import { saveReminderTime } from '../../data/reminderTime.ts';
import { askReminderPermission } from '../../data/phoneReminders.ts';
import { HisaabNative } from '../../data/nativeBridge.ts';
import { REMINDER_KINDS } from '../../core/reminders.ts';
import type { ReminderKind, ReminderPrefs } from '../../core/reminders.ts';
import { cleanReminderTime } from '../../core/reminder.ts';
import { useApp } from '../../data/context.tsx';
import { useReminderPermission } from './usePhoneReminders.ts';
import * as ui from '../../ui/styles.ts';
import { tr } from '../../core/i18n.ts';

// Each kind in a few words, with an example (written out so they can be translated).
function describe(kind: ReminderKind): { name: string; example: string } {
  switch (kind) {
    case 'daily': return { name: tr('Daily nudge'), example: tr('On a day nothing was logged, at your time') };
    case 'bills': return { name: tr('Card bills'), example: tr('3 days before the due day, and on the day') };
    case 'due': return { name: tr('Due items'), example: tr('3 days before, and on the day') };
    default: return { name: tr('Repeats to log'), example: tr('On the day a repeat is due') };
  }
}

const SWITCH_ROW = 'grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center min-h-[62px] py-2 cursor-pointer';

function Row({ name, example, checked, onChange }: Readonly<{ name: string; example: string; checked: boolean; onChange: (on: boolean) => void }>) {
  return (
    <li>
      <label className={SWITCH_ROW}>
        <span className="flex flex-col"><span className="text-[15px] font-semibold">{name}</span><span className="text-[13px] text-muted">{example}</span></span>
        <input type="checkbox" role="switch" className={ui.switchBox} aria-label={name} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      </label>
    </li>
  );
}

function openAndroidSettings(toast: (m: string) => void): void {
  HisaabNative.openNotificationSettings().catch(() => toast(tr("Open Android's Settings, Apps, Hisaab, Notifications.")));
}

// Settings, Notifications, On this phone (2.5.6, Android A3; the Android app only): reminders that arrive while Hisaab is closed.
// In the app this takes the place of the calendar-file reminder.
export function PhoneReminders() {
  const app = useApp();
  const prefs = reminderPrefs.use();
  const perm = useReminderPermission(true);
  const save = (p: Partial<ReminderPrefs>) => reminderPrefs.save({ ...prefs, ...p });

  async function turnOn() {
    const p = await askReminderPermission();
    if (p === 'granted') { save({ on: true }); app.toast(tr('Reminders are on.')); return; }
    app.toast(tr('Without notifications Hisaab cannot remind you. You can turn them on later.'));
  }
  function setKind(kind: ReminderKind, on: boolean) {
    save({ off: on ? prefs.off.filter((k) => k !== kind) : [...prefs.off, kind] });
  }
  // Allow again: Android asks if it still may, else its settings for Hisaab open.
  async function allow() {
    if ((await askReminderPermission()) !== 'granted') openAndroidSettings(app.toast);
  }
  function setTime(value: string) {
    if (value === '') return; // cleared while typing: the time stays until a new one is chosen
    const t = cleanReminderTime(value);
    save({ time: t });
    saveReminderTime(t);
  }

  // Refused for good, or reminders on but Android no longer allows them (taken away in its settings, or after months unused)
  const blocked = perm === 'denied' || (prefs.on && perm === 'prompt');
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[16px] leading-[22px] font-[650] text-ink">{tr('On this phone')}</h3>
      <p className="m-0 text-[14px] leading-5 text-muted">{tr('Reminders that arrive while Hisaab is closed: card bills, due items, repeats to log, and a nudge on days nothing was logged. Worked out on this phone; nothing is sent anywhere.')}</p>
      {blocked && (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-[14px] leading-5 text-ink">{tr("Android is not letting Hisaab show notifications. Allow them for Hisaab in Android's settings.")}</p>
          <button type="button" className={ui.btn('outline', 'none', 'min-h-12 text-[15px]')} onClick={() => { void allow(); }}>{tr('Allow notifications')}</button>
        </div>
      )}
      {!prefs.on && !blocked && <button type="button" className={ui.btn('solid', 'none', 'min-h-12 text-[15px]')} onClick={() => { void turnOn(); }}>{tr('Turn on reminders')}</button>}
      {prefs.on && (
        <>
          <ul className="list-none m-0 px-4 bg-card border border-line rounded-card [&>li+li]:border-t [&>li+li]:border-line">
            {REMINDER_KINDS.map((kind) => {
              const d = describe(kind);
              return <Row key={kind} name={d.name} example={d.example} checked={!prefs.off.includes(kind)} onChange={(on) => setKind(kind, on)} />;
            })}
            <Row name={tr('Show amounts in reminders')} example={tr('Off: reminders give no amounts, so none show on the lock screen')} checked={prefs.amounts} onChange={(on) => save({ amounts: on })} />
          </ul>
          <label className={ui.fieldBare}>
            <span>{tr('Daily nudge at')}</span>
            <input type="time" value={prefs.time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <p className="m-0 text-[13px] leading-[18px] text-muted">{tr('Bills, due items and repeats come at 10:00. Android can hold a reminder back a little while the phone sleeps. Reminders are set a week ahead each time Hisaab opens.')}</p>
          <button type="button" className={ui.btn('outline', 'none', 'min-h-12 text-[15px]')} onClick={() => { save({ on: false }); app.toast(tr('Reminders are off.')); }}>{tr('Turn off reminders')}</button>
        </>
      )}
    </section>
  );
}
