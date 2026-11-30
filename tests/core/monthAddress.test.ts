import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressMonth, groupInAddress, monthInAddress, monthSearch } from '../../src/core/monthAddress.ts';

test('the Month page reads a real month from its address and nothing else', () => {
  assert.equal(monthInAddress('2026-12'), '2026-12');
  assert.equal(monthInAddress('2027-01'), '2027-01');
  for (const bad of ['2026-13', '2026-00', '2026-1', '2026-12-01', 'december', '', undefined, null, 202612, ['2026-12']]) assert.equal(monthInAddress(bad), undefined, String(bad));
});

test('this month is never in the address, so the plain page is always the month it is', () => {
  assert.equal(addressMonth('2026-12', '2026-11'), '2026-12');
  assert.equal(addressMonth('2026-10', '2026-11'), '2026-10');
  assert.equal(addressMonth('2026-11', '2026-11'), undefined);
});

test('a group in the address is one of the four or none; the address carries only what is set', () => {
  assert.equal(groupInAddress('Saving'), 'Saving');
  for (const bad of ['Nope', 'saving', '', undefined, null, 3]) assert.equal(groupInAddress(bad), undefined, String(bad));
  assert.deepEqual(monthSearch(), {});
  assert.deepEqual(monthSearch('EMI'), { g: 'EMI' });
  assert.deepEqual(monthSearch(undefined, '2026-12'), { m: '2026-12' });
  assert.deepEqual(monthSearch('EMI', '2026-12'), { g: 'EMI', m: '2026-12' });
});
