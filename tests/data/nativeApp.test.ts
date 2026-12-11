// 2.5.1, the Android app: no service worker inside it, links that leave the phone point at the website, and Android's Back closes an open
// dialog first. 2.5.3 (A1): saving a file goes through the app's own plugin, and what other apps share in is checked before it is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const registered: string[] = [];
const onLoad: (() => void)[] = [];
Object.assign(globalThis, { window: { addEventListener: (t: string, f: () => void) => { if (t === 'load') onLoad.push(f); } }, document: { addEventListener: () => undefined, visibilityState: 'visible' } });
Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: { controller: null, addEventListener: () => undefined, register: async (u: string) => { registered.push(u); return { update: async () => undefined }; } } });
const { startWorker } = await import('../../src/data/updates.ts');
const { saveFile } = await import('../../src/ui/files.ts');
const { SITE_URL, publicAppUrl, webAppUrl, backInApp } = await import('../../src/data/native.ts');
const { Capacitor } = await import('@capacitor/core');
const { readIncoming } = await import('../../src/data/nativeBridge.ts');
const { cleanShared } = await import('../../src/features/payments/smsParse.ts');
const paths = await import('../../src/core/paths.ts');

test('the Android app registers no service worker; a browser does', () => {
  startWorker('./sw.js', true);
  onLoad.splice(0).forEach((f) => f());
  assert.deepEqual(registered, []);
  startWorker('./sw.js', false);
  onLoad.splice(0).forEach((f) => f());
  assert.deepEqual(registered, ['./sw.js']);
});

test('inside the Android app a file that cannot be saved answers failed, so a backup is not recorded as made', async () => {
  // no Android underneath here: the plugin call fails, as a write that fails on the phone would
  assert.equal(await saveFile('a.json', '{}', 'application/json', { keep: true, native: true }), 'failed');
  assert.equal(await saveFile('a.ics', 'x', 'text/calendar', { native: true }), 'failed');
});

test('what another app shares in is used only in the shapes the plugin sends', () => {
  assert.deepEqual(readIncoming({ text: 'Rs 250 debited' }), { kind: 'text', text: 'Rs 250 debited' });
  assert.deepEqual(readIncoming({ image: '/data/user/0/app/cache/incoming/shared-1' }), { kind: 'image', path: '/data/user/0/app/cache/incoming/shared-1' });
  assert.deepEqual(readIncoming({ open: 'income' }), { kind: 'open', to: 'income' });
  assert.deepEqual(readIncoming({ error: 'too-large' }), { kind: 'error', why: 'too-large' });
  for (const bad of [null, undefined, 'text', {}, { open: 'settings' }, { image: 'https://elsewhere/x.jpg' }, { error: 'other' }, { text: 5 }]) assert.equal(readIncoming(bad), null);
});

test('a shared message is trimmed to 2,000 characters, as one in the address', () => {
  assert.equal(cleanShared('   '), null);
  assert.equal(cleanShared('  Rs 99 spent  '), 'Rs 99 spent');
  assert.equal(cleanShared('x'.repeat(5000))?.length, 2000);
});

test('links made in the app point at the website, never at the app\'s own https://localhost', () => {
  const real = Capacitor.isNativePlatform;
  try {
    Capacitor.isNativePlatform = () => true;
    assert.equal(publicAppUrl(), SITE_URL);
  } finally {
    Capacitor.isNativePlatform = real;
  }
  assert.match(SITE_URL, /^https:\/\/(?!localhost)/);
  const { BASEPATH, appRootUrl } = paths;
  assert.equal(webAppUrl('https://example.org/settings?x=1#y'), appRootUrl('https://example.org/settings?x=1#y', BASEPATH)); // in a browser: where it runs
  assert.equal(publicAppUrl(), webAppUrl());
});

type FakeDialog = { cancels: number; closed: boolean; prevent: boolean; dispatchEvent: (e: Event) => boolean; close: () => void };
const dialog = (prevent = false): FakeDialog => {
  const d: FakeDialog = { cancels: 0, closed: false, prevent, dispatchEvent: (e) => { d.cancels++; if (d.prevent) e.preventDefault(); return true; }, close: () => { d.closed = true; } };
  return d;
};
const docWith = (list: FakeDialog[]) => ({ querySelectorAll: () => list as unknown as NodeListOf<Element> }) as unknown as Pick<Document, 'querySelectorAll'>;

test('Back closes the top open dialog, lets one with its own cancel answer, and with none lets Android go back', () => {
  assert.equal(backInApp(docWith([])), false);
  const under = dialog(); const top = dialog();
  assert.equal(backInApp(docWith([under, top])), true);
  assert.deepEqual([top.cancels, top.closed, under.cancels], [1, true, 0]);
  const asks = dialog(true); // a question: its cancel handler answers "no" and closes it itself
  assert.equal(backInApp(docWith([asks])), true);
  assert.deepEqual([asks.cancels, asks.closed], [1, false]);
});
