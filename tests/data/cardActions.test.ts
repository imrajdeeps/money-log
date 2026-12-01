import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { memoryStore } from '../../src/data/store.ts';
import type { Engine } from '../../src/data/appApi.ts';
import { useCardActions } from '../../src/data/useCardActions.ts';
import type { CardActions } from '../../src/data/useCardActions.ts';
import type { CardsBlock, GoalsBlock } from '../../src/data/sync.ts';
import { cardOf } from '../../src/core/cards.ts';
import { addWorthItem } from '../../src/core/worth.ts';

const input = { name: 'HDFC', kind: 'c' as const, statementDay: 25, dueDay: 15, owed: 100, bill: 0, billToday: false, logged: true, account: null, cats: [], main: true };

async function withOneLine() {
  const store = memoryStore();
  const r = addWorthItem({}, { name: 'Amex', side: 'd', cls: 'card', amount: '50000', emi: '', rate: '' }, '2026-12-01', '2026-12-01T00:00:00.000Z', 'amex');
  assert.ok(r.ok);
  await store.setMeta('goals', { items: r.items, dirty: 0 });
  const got: { actions: CardActions | null } = { actions: null };
  const App = () => { got.actions = useCardActions({ current: { store } as unknown as Engine }, async () => {}); return null; };
  renderToString(createElement(App));
  const line = async (id: string) => cardOf((await store.getMeta<CardsBlock>('cards'))!.items, id)!.acc;
  const lines = async () => Object.keys((await store.getMeta<GoalsBlock>('goals'))!.items).length;
  return { actions: got.actions!, line, lines };
}

test('a card added as a new line in net worth never takes the line of another card', async () => {
  const { actions, line, lines } = await withOneLine();
  const r = await actions.add(input, true);
  assert.ok(r.ok);
  assert.notEqual(await line(r.id), 'amex');
  assert.notEqual(await line(r.id), null);
  assert.equal(await lines(), 2);
});

test('a card changed to a new line gets one of its own; only setting up the accounts guesses the line there is', async () => {
  const { actions, line, lines } = await withOneLine();
  const r = await actions.add(input, false);
  assert.ok(r.ok);
  assert.equal(await line(r.id), null);
  await actions.newItem(r.id);
  assert.notEqual(await line(r.id), 'amex');
  assert.equal(await lines(), 2);

  const other = await withOneLine();
  const c = await other.actions.add(input, false);
  assert.ok(c.ok);
  await other.actions.giveItems();
  assert.equal(await other.line(c.id), 'amex');
  assert.equal(await other.lines(), 1);
});

test('the 2.4 section of the schema can be run by itself: it allows the same blocks as the top of the file', () => {
  const sql = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');
  const lists = [...sql.matchAll(/add constraint plan_blocks_block_known check \((.*)\);/g)].map((m) => m[1]);
  assert.equal(lists.length, 2);
  assert.equal(lists[0], lists[1]);
  assert.match(lists[1]!, /'cards'/);
  assert.ok(sql.lastIndexOf('plan_blocks_block_known check') > sql.indexOf('-- Version 2.4: Cards'));
});
