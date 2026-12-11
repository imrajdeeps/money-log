// Ways into the Android app from outside (2.5.3, Android A1): Share, Hisaab from another app (a bank message, or a picture for a receipt)
// and the icon's long-press shortcuts (Add expense, Add income, This month). Each waits until the app is ready and the PIN screen, if
// any, is out of the way, so nothing lands on a page nobody can see. 2.5.6 (A3): a tapped reminder, the same way. The website has none of this.
import { useEffect, useState } from 'react';
import { listenIncoming, readSharedPicture, HisaabNative } from '../data/nativeBridge.ts';
import { listenReminderTaps } from '../data/phoneReminders.ts';
import type { ReminderTarget } from '../core/reminders.ts';
import type { Incoming } from '../data/nativeBridge.ts';
import { isNativeApp } from '../data/native.ts';
import { cleanShared } from '../features/payments/index.ts';
import { tr } from '../core/i18n.ts';

interface Ways {
  ready: boolean;
  locked: boolean;
  goAdd: () => void;
  goAddIncome: () => void;
  goMonth: () => void;
  goTarget: (to: ReminderTarget) => void;
  setSms: (text: string) => void;
  setPicture: (picture: Blob) => void;
  toast: (msg: string) => void;
}

export function useNativeEntry({ ready, locked, goAdd, goAddIncome, goMonth, goTarget, setSms, setPicture, toast }: Ways, native = isNativeApp()): void {
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [tapped, setTapped] = useState<ReminderTarget | null>(null);

  useEffect(() => (native ? listenIncoming(setIncoming) : undefined), [native]);
  useEffect(() => (native ? listenReminderTaps(setTapped) : undefined), [native]);

  useEffect(() => {
    if (!tapped || !ready || locked) return;
    setTapped(null);
    goTarget(tapped);
  }, [tapped, ready, locked, goTarget]);

  // The shortcuts' words follow the app's language: the shell is drawn again when it changes, so this runs again then.
  useEffect(() => {
    if (!native) return;
    const items = [{ id: 'add', label: tr('Add expense') }, { id: 'income', label: tr('Add income') }, { id: 'month', label: tr('This month') }] as const;
    HisaabNative.setShortcuts({ items: [...items] }).catch(() => undefined);
  }, [native]);

  useEffect(() => {
    if (!incoming || !ready || locked) return;
    setIncoming(null);
    if (incoming.kind === 'open') {
      ({ add: goAdd, income: goAddIncome, month: goMonth })[incoming.to]();
    } else if (incoming.kind === 'text') {
      const text = cleanShared(incoming.text);
      if (text) setSms(text); // the shell then opens Add expense, which reads it as a pasted message
    } else if (incoming.kind === 'image') {
      goAdd();
      readSharedPicture(incoming.path).then(setPicture, () => toast(tr('That picture could not be read. Try a JPEG or PNG photo.')));
    } else {
      toast(incoming.why === 'too-large' ? tr('That picture is too large (over 20 MB).') : tr('That picture could not be read. Try a JPEG or PNG photo.'));
    }
  }, [incoming, ready, locked, goAdd, goAddIncome, goMonth, setSms, setPicture, toast]);
}
