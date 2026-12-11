import { test } from 'node:test';
import assert from 'node:assert/strict';

type G = Omit<typeof globalThis, 'localStorage'> & { localStorage?: unknown };
const g = globalThis as unknown as G;

test('Erase forgets the account\'s device preferences and keeps how the app looks', async () => {
  const m = new Map<string, string>();
  const stash = g.localStorage;
  g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  try {
    const { clearAccountPrefs, shareSwitches, sharesFrom, myUpi, worthKept, soundsOn } = await import('../../src/data/phonePrefs.ts');
    const account = ['money-log.count-shares', 'money-log.shares-from', 'money-log.shares-kept', 'money-log.left-out-kept', 'money-log.worth-auto',
      'money-log.networth-kept', 'money-log.upi', 'money-log.upi-of', 'money-log.group-seen-keys', 'money-log.recap-seen', 'money-log.card.c', 'money-log.card.d'];
    for (const k of account) m.set(k, '"x"');
    m.set('money-log.sounds', 'false');
    m.set('money-log.theme', 'dark');
    m.set('money-log.lang', 'hi');
    sharesFrom.load(); // a value read before the erase must not come back from memory
    clearAccountPrefs();
    for (const k of account) assert.equal(m.has(k), false, k);
    assert.deepEqual(shareSwitches.load(), {});
    assert.equal(sharesFrom.load(), '');
    assert.equal(myUpi.load(), '');
    assert.deepEqual(worthKept.load(), []);
    assert.equal(soundsOn.load(), false, 'the sound choice stays');
    assert.equal(m.get('money-log.theme'), 'dark');
    assert.equal(m.get('money-log.lang'), 'hi');
  } finally {
    g.localStorage = stash;
  }
});
