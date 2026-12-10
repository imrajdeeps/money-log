// Clipboard, share-sheet and file helpers.

import { tr } from '../core/i18n.ts';
import { isNativeApp } from '../data/native.ts';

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
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/** What a caller tells the person when saveFile answers 'unavailable'. */
export const notInApp = (): string => tr('Saving files is not in the Android app yet. Open Hisaab in the browser to save this.');

/**
 * Opens the phone's share sheet with the file (Save to Files, AirDrop, ...), or downloads it where that is not possible. Inside the Android
 * app (2.5.1) neither works yet, so it answers 'unavailable' and saves nothing: the caller must not record the file as saved.
 */
export async function saveFile(name: string, text: string, type: string, native = isNativeApp()): Promise<'shared' | 'downloaded' | 'cancelled' | 'unavailable'> {
  if (native) return 'unavailable';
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

export async function readTextFile(file: File, maxBytes = 2_000_000): Promise<string> {
  if (file.size > maxBytes) throw new Error(tr('That file is too large.'));
  return file.text();
}
