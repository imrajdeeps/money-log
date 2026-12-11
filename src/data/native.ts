// Whether Hisaab runs as the Android app (Capacitor, version 2.5.1) rather than in a browser. The app's files are inside the app there,
// so the parts made for the website (the service worker, the "new version" bar) stay out of it, and links that leave the phone point at the
// website, never at the app's own address (https://localhost, which is nothing on another phone).
import { Capacitor } from '@capacitor/core';
import { BASEPATH, appRootUrl } from '../core/paths.ts';

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

/** The website's address, for links made inside the app. VITE_SITE_URL changes it for another copy of Hisaab. */
export const SITE_URL: string = import.meta.env?.VITE_SITE_URL || 'https://imrajdeeps.github.io/money-log/';

/** The website's root as seen from the page that is open (in a browser, where the app runs). */
export const webAppUrl = (pageUrl: string = globalThis.location?.href ?? SITE_URL): string => appRootUrl(pageUrl, BASEPATH);

/** The app's address for links that leave this phone (invitations, the password reset email, the calendar reminder). */
export const publicAppUrl = (): string => (isNativeApp() ? SITE_URL : webAppUrl());

/**
 * Android's Back inside the app: the app (MainActivity.java) asks this first. An open dialog or sheet is closed, as Escape would
 * (its own cancel handler may answer instead); true means it was handled, false lets Android go back a page or leave the app.
 */
export function backInApp(doc: Pick<Document, 'querySelectorAll'> = document): boolean {
  const open = [...doc.querySelectorAll('dialog[open]')].pop() as HTMLDialogElement | undefined;
  if (!open) return false;
  const ev = new Event('cancel', { cancelable: true });
  open.dispatchEvent(ev);
  if (!ev.defaultPrevented) open.close();
  return true;
}

/** Once, at start, inside the app only. */
export function installNativeApp(native = isNativeApp()): void {
  if (native) Object.assign(globalThis, { hisaabBack: () => backInApp() });
}
