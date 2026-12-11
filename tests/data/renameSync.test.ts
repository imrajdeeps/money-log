// 2.5.2: a rename done on one phone reaches the other through sync (docs/prd-rename-category.md), with the writing code the app runs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMock, API_KEY } from '../support/mock-supabase.ts';
import type { Mock } from '../support/mock-supabase.ts';
import { createSync } from '../../src/data/sync.ts';
import type { MineBlock, RecurBlock } from '../../src/data/sync.ts';
import { memoryStore } from '../../src/data/store.ts';
import { renameInStore } from '../../src/data/renameStore.ts';
import { addCategory, categoryList, setBudget } from '../../src/core/categories.ts';
import type { Mine } from '../../src/core/categories.ts';
import { addRecurring } from '../../src/core/recurring.ts';
import type { Recurring } from '../../src/core/recurring.ts';
import { planRename } from '../../src/core/renameCategory.ts';
import type { RenameReady } from '../../src/core/renameCategory.ts';
import { editEntry, makeEntry } from '../../src/core/logic.ts';

let mock: Mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

function device() {
  const net = { offline: false };
  const store = memoryStore();
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (net.offline) throw new TypeError('fetch failed');
    return fetch(input, init);
  }) as typeof fetch;
  const sync = createSync({ store, config: { supabaseUrl: mock.url, supabaseKey: API_KEY }, fetchFn });
  const signIn = async () => { await sync.init(); await sync.requestCode('me@example.com'); await sync.verifyCode('me@example.com', '123456'); };
  return { net, store, sync, signIn };
}
type Device = ReturnType<typeof device>;
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const mineOf = async (d: Device): Promise<Mine> => (await d.store.getMeta<MineBlock>('mine'))?.items ?? {};
const recurOf = async (d: Device): Promise<Recurring> => (await d.store.getMeta<RecurBlock>('recurring'))?.items ?? {};
const ownNames = async (d: Device) => categoryList(await mineOf(d)).filter((c) => c.source === 'mine').map((c) => [c.name, c.budget]);

// One phone sets up Gym with a budget, a payment and a repeat, and both phones have it.
async function twoPhonesWithGym() {
  mock.state.entries.clear(); mock.state.plans.clear();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  const t = iso(-60_000);
  await a.store.mutateMeta<MineBlock>('mine', (cur) => {
    const r = addCategory(cur?.items ?? {}, categoryList(cur?.items ?? {}), 'Gym', 'Spending', t);
    assert.ok(r.ok);
    return { items: setBudget(r.mine, categoryList(r.mine).find((c) => c.name === 'Gym')!, 2000, t), dirty: 1 };
  });
  await a.store.mutateMeta<RecurBlock>('recurring', (cur) => {
    const r = addRecurring(cur?.items ?? {}, { category: 'Gym', amount: 1500, day: 3, method: 'UPI', note: 'Membership' }, t);
    assert.ok(r.ok);
    return { items: r.items, dirty: 1 };
  });
  const pay = makeEntry({ amount: 750, category: 'Gym', method: 'UPI', note: 'Shoes', date: '2026-12-05' }, t);
  await a.store.putEntries([pay]);
  await a.sync.sync();
  await b.sync.sync();
  return { a, b, pay };
}

async function renameOn(d: Device, from: string, to: string) {
  const [entries, mine, recurring, me] = await Promise.all([d.store.allEntries(), mineOf(d), recurOf(d), d.store.getMeta<string>('localOwner')]);
  const agreed = planRename({ mine, cards: {}, goals: {}, recurring, entries, me: me ?? null }, from, to);
  assert.ok(agreed.ok, agreed.ok ? '' : agreed.error);
  return renameInStore(d.store, from, to, agreed as RenameReady, iso());
}

test('a rename on one phone reaches the other: the category, its budget, the payment and the repeat', async () => {
  const { a, b, pay } = await twoPhonesWithGym();
  assert.deepEqual(await ownNames(b), [['Gym', 2000]]);
  const r = await renameOn(a, 'Gym', 'Fitness');
  assert.ok(r.ok);
  await a.sync.sync();
  await b.sync.sync();
  assert.deepEqual(await ownNames(b), [['Fitness', 2000]], 'the old name is gone and the budget is not counted twice');
  assert.equal((await b.store.allEntries()).find((e) => e.id === pay.id)!.category, 'Fitness');
  assert.deepEqual(Object.values(await recurOf(b)).map((x) => x.c), ['Fitness']);
  assert.equal(a.sync.getState().pending, 0);
  assert.equal(b.sync.getState().pending, 0);
});

test('a merge on one phone reaches the other, budgets added', async () => {
  const { a, b } = await twoPhonesWithGym();
  await a.store.mutateMeta<MineBlock>('mine', (cur) => {
    const r = addCategory(cur!.items, categoryList(cur!.items), 'Wellness', 'Spending', iso(-30_000));
    assert.ok(r.ok);
    return { items: setBudget(r.mine, categoryList(r.mine).find((c) => c.name === 'Wellness')!, 500, iso(-30_000)), dirty: 1 };
  });
  await a.sync.sync(); await b.sync.sync();
  const r = await renameOn(a, 'Gym', 'Wellness');
  assert.ok(r.ok && r.kind === 'merge');
  await a.sync.sync(); await b.sync.sync();
  assert.deepEqual(await ownNames(b), [['Wellness', 2500]]);
});

test('the limit said in the plan: an edit made offline before the rename and synced after it loses to the rename', async () => {
  const { a, b, pay } = await twoPhonesWithGym();
  b.net.offline = true;
  const cur = (await b.store.allEntries()).find((e) => e.id === pay.id)!;
  await b.store.putEntries([editEntry(cur, { amount: 800 }, iso(-5_000))]);
  await renameOn(a, 'Gym', 'Fitness');
  await a.sync.sync();
  b.net.offline = false;
  await b.sync.sync();
  const got = (await b.store.allEntries()).find((e) => e.id === pay.id)!;
  assert.deepEqual([got.category, got.amount], ['Fitness', 750], 'the later change (the rename) wins the whole payment');
});
