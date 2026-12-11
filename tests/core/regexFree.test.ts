// The SonarJS cleanup (2.5.5) replaced regexes that backtrack with small functions. Each one is checked here against the regex it
// replaced, on the inputs that matter, so the app reads the same things as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimTrailing } from '../../src/core/trimEnd.ts';
import { looksLikeEmail } from '../../src/data/sync.ts';
import { afterBalanceWord, withoutLongNumber } from '../../src/features/payments/smsParse.ts';
import { isPositive, isZeroOrMore } from '../../src/core/numberChecks.ts';
import { byCodeUnit } from '../../src/core/textOrder.ts';

test('trimTrailing cuts what /x+$/ cut', () => {
  for (const s of ['', '/', '///', 'a', 'a/', 'a//', '/a/b//', 'a/b']) assert.equal(trimTrailing(s, '/'), s.replace(/\/+$/, ''), s);
  for (const s of ['asha@ybl.', 'asha@ybl...', 'a.b']) assert.equal(trimTrailing(s, '.'), s.replace(/[.]+$/, ''), s);
  for (const s of ['Swiggy.', 'Swiggy,;:-', 'A-B', '-']) assert.equal(trimTrailing(s, '.,;:-'), s.replace(/[.,;:\-]+$/, ''), s);
});

test('looksLikeEmail accepts what the old email regex accepted', () => {
  const old = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  for (const s of ['a@b.c', 'name@example.org', 'a.b@c.d.e', 'a@b.', 'a@.b', 'a@b..c', '@b.c', 'a@@b.c', 'a@b@c.d', 'a b@c.d', 'a@bc', '', 'a@b.c ', 'x@y.z.']) {
    assert.equal(looksLikeEmail(s), old(s), s);
  }
});

test('the balance check skips what it skipped before, and also "Bal is:"', () => {
  const old = (s: string) => /(bal|balance|available|avl|limit|outstanding|due)\W*(?:is|:|-)?\s*$/.test(s);
  for (const s of ['avl bal: ', 'avl bal ', 'balance is ', 'limit - ', 'outstanding ', 'total due ', 'overdue: ', 'avlbal ', 'spent ', 'bal 5 ', 'paid to bala ', 'debited ', '']) {
    assert.equal(afterBalanceWord(s), old(s), s);
  }
  for (const s of ['avl balis ', 'avl bal is - ', 'balance is. ', 'this ', 'bal - is ']) assert.equal(afterBalanceWord(s), old(s), s);
  assert.equal(afterBalanceWord('avl bal is: '), true, 'a colon after "is" is a balance too (the old regex missed it)');
});

test('withoutLongNumber drops what /[.\\-_]?\\d{5,}$/ dropped', () => {
  for (const s of ['swiggy', 'swiggy.12345', 'swiggy12345678', 'swiggy_1234', 'swiggy-123456', 'ab1.23456', 'q.r.12345', '12345', '.12345', 'paytm9']) {
    assert.equal(withoutLongNumber(s), s.replace(/[.\-_]?\d{5,}$/, ''), s);
  }
});

test('isPositive and isZeroOrMore turn away NaN and a missing value, as !(x > 0) did', () => {
  for (const v of [1, 0.01, 0, -1, Number.NaN, Infinity, undefined as unknown as number]) {
    assert.equal(isPositive(v), v > 0, String(v));
    assert.equal(isZeroOrMore(v), v >= 0, String(v));
  }
});

test('byCodeUnit sorts as sort() with no compare function did', () => {
  const list = ['b', 'B', 'a', '2026-12-01', '2026-11-30', 'é', 'Z', '_', 'aa', ''];
  assert.deepEqual([...list].sort(byCodeUnit), [...list].sort());
});

test('the crash report hides every email address the old regex hid, however long', async () => {
  const { describeError } = await import('../../src/core/crashReport.ts');
  const old = (s: string) => s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(email)');
  const samples = ['write to a.b+c@x.co.in now', 'a@b@c.d', 'a@b', '@x.com', 'x@y.', 'one@a.b two@c.d', `${'a'.repeat(70)}@x.com`, `a@${'b'.repeat(70)}.com`, 'a@b.c.d.e.f.g.h.i.j.k', 'no address', 'p@q.r!', 'mail:me@here.org.'];
  for (const s of samples) assert.equal(describeError(new Error(s)).message, old(s), s);
});
