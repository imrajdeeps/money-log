// 2.5.1, the Android app: no service worker inside it, saving a file says it is not there yet, links that leave the phone point at the
// website, and Android's Back closes an open dialog first.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const registered: string[] = [];
const onLoad: (() => void)[] = [];
Object.assign(globalThis, { window: { addEventListener: (t: string, f: () => void) => { if (t === 'load') onLoad.push(f); } }, document: { addEventListener: () => undefined, visibilityState: 'visible' } });
Object.defineProperty(globalThis.navigator, 'serviceWorker', { configurable: true, value: { controller: null, addEventListener: () => undefined, register: async (u: string) => { registered.push(u); return { update: async () => undefined }; } } });
const { startWorker } = await import('../../src/data/updates.ts');
const { saveFile } = await import('../../src/ui/files.ts');
const { SITE_URL, publicAppUrl, backInApp } = await import('../../src/data/native.ts');
const paths = await import('../../src/core/paths.ts');

test('the Android app registers no service worker; a browser does', () => {
  startWorker('./sw.js', true);
  onLoad.splice(0).forEach((f) => f());
  assert.deepEqual(registered, []);
  startWorker('./sw.js', false);
  onLoad.splice(0).forEach((f) => f());
  assert.deepEqual(registered, ['./sw.js']);
});

test('inside the Android app saveFile saves nothing and says so, so a backup is not recorded as made', async () => {
  assert.equal(await saveFile('a.json', '{}', 'application/json', true), 'unavailable');
});

test('links made in the app point at the website, never at the app\'s own https://localhost', () => {
  assert.equal(publicAppUrl(true, 'https://localhost/settings'), SITE_URL);
  assert.match(SITE_URL, /^https:\/\/(?!localhost)/);
  const { BASEPATH, appRootUrl } = paths;
  assert.equal(publicAppUrl(false, 'https://example.org/settings?x=1#y'), appRootUrl('https://example.org/settings?x=1#y', BASEPATH)); // in a browser: where it runs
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
