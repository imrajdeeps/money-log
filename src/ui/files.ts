// Clipboard, share-sheet and file helpers.

import { tr } from '../core/i18n.ts';
import { isNativeApp } from '../data/native.ts';
import { HisaabNative } from '../data/nativeBridge.ts';

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the older way */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.className = 'offscreen';
  document.body.append(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; } // NOSONAR: the deprecated way, kept only for browsers without the Clipboard API
  ta.remove();
  return ok;
}

/** What a caller tells the person when saveFile answers 'failed' (only inside the Android app). */
export const notSaved = (): string => tr('The file could not be saved. Try again.');

export type SaveResult = 'shared' | 'downloaded' | 'saved' | 'cancelled' | 'failed';

/**
 * Opens the phone's share sheet with the file (Save to Files, AirDrop, ...), or downloads it where that is not possible. Inside the Android
 * app (2.5.3) a file to keep (a backup) goes through Android's Save to screen, where the person picks the folder ('saved'); any other
 * goes to the share sheet, and counts as 'shared' only when an app was picked there. 'cancelled' and 'failed': nothing was saved, so the
 * caller must not record it as saved.
 */
export async function saveFile(name: string, text: string, type: string, { keep = false, native = isNativeApp() }: { keep?: boolean; native?: boolean } = {}): Promise<SaveResult> {
  if (native) return saveInApp(name, text, type, keep);
  const file = new File([text], name, { type });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (nav.canShare && navigator.share && nav.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}

async function saveInApp(name: string, text: string, type: string, keep: boolean): Promise<SaveResult> {
  try {
    if (keep) return (await HisaabNative.saveDocument({ name, mime: type, text })).saved ? 'saved' : 'cancelled';
    return (await HisaabNative.shareFile({ name, mime: type, text, title: name })).shared ? 'shared' : 'cancelled';
  } catch {
    return 'failed';
  }
}

export async function readTextFile(file: File, maxBytes = 2_000_000): Promise<string> {
  if (file.size > maxBytes) throw new Error(tr('That file is too large.'));
  return file.text();
}
