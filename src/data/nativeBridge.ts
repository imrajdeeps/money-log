// The page's side of Hisaab's own Android plugin (2.5.3, Android A1; the Java is HisaabNativePlugin.java): saving a file, what another app
// shares into Hisaab, and the long-press shortcuts. Only inside the Android app; the website never calls it.
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export type Opening = 'add' | 'income' | 'month';
const OPENINGS: readonly Opening[] = ['add', 'income', 'month'];

/** What arrived from outside: a message's text, a picture (a file in the app's cache), a shortcut, or a picture that could not be kept. */
export type Incoming =
  | { kind: 'text'; text: string }
  | { kind: 'image'; path: string }
  | { kind: 'open'; to: Opening }
  | { kind: 'error'; why: 'too-large' | 'unreadable' };

interface HisaabNativePlugin {
  saveDocument(o: { name: string; mime: string; text: string }): Promise<{ saved: boolean }>;
  shareFile(o: { name: string; mime: string; text: string; title: string }): Promise<{ shared: boolean }>;
  takeIncoming(): Promise<{ incoming?: unknown }>;
  forgetPicture(): Promise<void>;
  setShortcuts(o: { items: { id: Opening; label: string }[] }): Promise<void>;
  openNotificationSettings(): Promise<void>;
  addListener(event: 'incoming', fn: () => void): Promise<PluginListenerHandle>;
}

export const HisaabNative = registerPlugin<HisaabNativePlugin>('HisaabNative');

const isOpening = (v: unknown): v is Opening => OPENINGS.includes(v as Opening);

/** What the plugin handed over, checked: anything else is ignored. */
export function readIncoming(raw: unknown): Incoming | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.text === 'string') return { kind: 'text', text: o.text };
  if (typeof o.image === 'string' && o.image.startsWith('/')) return { kind: 'image', path: o.image };
  if (isOpening(o.open)) return { kind: 'open', to: o.open };
  if (o.error === 'too-large' || o.error === 'unreadable') return { kind: 'error', why: o.error };
  return null;
}

let leftover: Incoming | null = null; // taken just as a listener stopped (the screen drawn again): the next listener gets it

/**
 * Calls `on` with each thing that arrives, from the start (a share or shortcut that opened the app) and while it is open. Each is handed
 * over once. Returns the way to stop listening.
 */
export function listenIncoming(on: (what: Incoming) => void): () => void {
  let stopped = false;
  const take = async () => {
    try {
      const what = readIncoming((await HisaabNative.takeIncoming()).incoming);
      if (!what) return;
      if (stopped) leftover = what; else on(what);
    } catch { /* nothing to take */ }
  };
  const handle = HisaabNative.addListener('incoming', () => { void take(); });
  if (leftover) { const what = leftover; leftover = null; on(what); }
  void take();
  return () => {
    stopped = true;
    void handle.then((h) => h.remove()).catch(() => undefined);
  };
}

/** A shared picture, read from the app's cache through the app's own address (https://localhost/_capacitor_file_/...). */
export async function readSharedPicture(path: string): Promise<Blob> {
  try {
    const res = await fetch(Capacitor.convertFileSrc(path));
    if (!res.ok) throw new Error(String(res.status));
    return await res.blob();
  } finally {
    HisaabNative.forgetPicture().catch(() => undefined); // read (or unreadable): the app's copy is not kept
  }
}
