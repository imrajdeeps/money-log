import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMock, API_KEY } from '../support/mock-supabase.ts';
import type { Mock } from '../support/mock-supabase.ts';
import { createSync, SyncError } from '../../src/data/sync.ts';
import { memoryStore } from '../../src/data/store.ts';
import { makeBackup, parseBackup } from '../../src/data/backup.ts';
import type { CardsBlock } from '../../src/data/sync.ts';
import { addCard, allCards, sameCards } from '../../src/core/cards.ts';
import { restoreLinks, setLink } from '../../src/core/cardLinks.ts';
import type { CardLinks } from '../../src/core/cardLinks.ts';
import { makeEntry, editEntry, softDelete } from '../../src/core/logic.ts';
import type { Entry, Plan } from '../../src/core/logic.ts';

let mock: Mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

interface Net {
  offline: boolean;
  beforePost?: () => Promise<void>; // runs just before the next push of entries
  beforeBlockPost?: () => Promise<void>; // runs just before the next push of a plan block or the Done marks
  holdPull?: Promise<void>; // delays the response of the next pull of entries until it settles
  afterGet?: () => void; // runs after each page of entries has been served
}
function device(email = 'me@example.com', cfg?: { supabaseUrl: string; supabaseKey: string }) {
  const net: Net = { offline: false };
  const store = memoryStore();
  const fetchFn = (async (input: any, init?: any) => {
    if (net.offline) throw new TypeError('fetch failed');
    if (net.beforePost && init?.method === 'POST' && String(input).includes('/rest/v1/entries')) { const f = net.beforePost; net.beforePost = undefined; await f(); }
    if (net.beforeBlockPost && init?.method === 'POST' && String(input).includes('/rest/v1/plan_blocks')) { const f = net.beforeBlockPost; net.beforeBlockPost = undefined; await f(); }
    const res = await fetch(input, init);
    if (String(input).includes('/rest/v1/entries?select')) {
      net.afterGet?.();
      if (net.holdPull) { const g = net.holdPull; net.holdPull = undefined; await g; }
    }
    return res;
  }) as typeof fetch;
  const sync = createSync({ store, config: cfg ?? { supabaseUrl: mock.url, supabaseKey: API_KEY }, fetchFn });
  const signIn = async () => { await sync.init(); await sync.requestCode(email); await sync.verifyCode(email, '123456'); };
  return { net, store, sync, signIn };
}

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const entry = (over: Partial<Parameters<typeof makeEntry>[0]> = {}): Entry =>
  makeEntry({ amount: 100, category: 'Rent', method: 'UPI', note: 'n', date: '2026-11-09', ...over }, iso());
const reset = () => { mock.state.entries.clear(); mock.state.plans.clear(); mock.state.profiles.clear(); mock.state.profilesTableMissing = false; mock.state.sessions.length = 0; mock.state.signIns.length = 0; mock.state.signInFunctionsMissing = false; mock.state.groups.clear(); mock.state.members.clear(); mock.state.invites.clear(); mock.state.settlements.clear(); mock.state.repeats.clear(); mock.state.repeatsTableMissing = false; mock.state.receipts.clear(); mock.state.objects.clear(); mock.state.history.length = 0; mock.state.users.clear(); mock.state.passwords.clear(); mock.state.unconfirmed.clear(); mock.state.confirmSignups = false; mock.state.signupsOpen = true; mock.state.recoveries.length = 0; mock.state.requests.length = 0; mock.state.failNext = null; mock.state.accessTtlSec = 3600; };

test('without a Supabase URL and key the app stays local and never touches the network', async () => {
  reset();
  const d = device('x@example.com', { supabaseUrl: '', supabaseKey: '' });
  await d.sync.init();
  assert.equal(d.sync.getState().mode, 'local');
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'local');
  await assert.rejects(d.sync.requestCode('a@b.co'));
  assert.equal(mock.state.requests.length, 0);
});

test('sign-in: a wrong code is refused with a readable message, the right one signs in', async () => {
  reset();
  const d = device();
  await d.sync.init();
  assert.equal(d.sync.getState().mode, 'signedout');
  await assert.rejects(d.sync.requestCode('not-an-email'), /valid email/);
  await d.sync.requestCode('me@example.com');
  await assert.rejects(d.sync.verifyCode('me@example.com', '000000'), /invalid|expired/i);
  await assert.rejects(d.sync.verifyCode('me@example.com', 'abc'), /6 digits/);
  assert.equal(await d.store.getMeta('session'), undefined);
  await d.sync.verifyCode('me@example.com', '123456');
  assert.equal(d.sync.getState().mode, 'idle');
  assert.equal(d.sync.getState().email, 'me@example.com');
  assert.ok(await d.store.getMeta('session'));
});

test('push: entries made on the phone reach the cloud and are marked clean', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry(), entry({ category: 'Groceries' }), entry({ amount: 12.5 })]);
  await d.sync.refreshPending();
  assert.equal(d.sync.getState().pending, 3);
  await d.sync.sync();
  const s = d.sync.getState();
  assert.equal(s.mode, 'idle');
  assert.equal(s.pending, 0);
  assert.equal(mock.state.entries.size, 3);
  const uid = mock.state.users.get('me@example.com');
  for (const r of mock.state.entries.values()) { assert.equal(r.owner_id, uid); assert.ok(r.synced_at); }
  assert.ok((await d.store.allEntries()).every((e) => e.dirty === 0 && e.owner_id === uid));
});

test('an entry edited while a push is in flight stays waiting and goes out on the next sync', async () => {
  reset();
  const d = device();
  await d.signIn();
  const e = entry({ note: 'before' });
  await d.store.putEntries([e]);
  d.net.beforePost = async () => { await d.store.putEntries([editEntry(e, { note: 'edited mid-flight' }, iso(1000))]); };
  await d.sync.sync();
  const mid = (await d.store.getEntry(e.id))!;
  assert.equal(mid.note, 'edited mid-flight');
  assert.equal(mid.dirty, 1);
  assert.equal(mock.state.entries.get(e.id).note, 'before');
  await d.sync.sync();
  assert.equal((await d.store.getEntry(e.id))!.dirty, 0);
  assert.equal(mock.state.entries.get(e.id).note, 'edited mid-flight');
});

test('pull: a second phone receives entries, edits and deletions', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  const e1 = entry({ note: 'one' }); const e2 = entry({ note: 'two' });
  await a.store.putEntries([e1, e2]);
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.allEntries()).length, 2);
  await a.store.putEntries([softDelete({ ...e1, dirty: 0 }, iso(2000))]);
  await a.sync.sync(); await b.sync.sync();
  const got = (await b.store.getEntry(e1.id))!;
  assert.ok(got.deleted_at);
  assert.equal(got.dirty, 0);
});

for (const [label, bAt, winner] of [['B edited later', 2000, 'from B'], ['B edited earlier', 500, 'from A']] as const) {
  test(`both phones edit the same entry (${label}): the latest edit wins and both phones end up identical`, async () => {
    reset();
    const a = device(); const b = device();
    await a.signIn(); await b.signIn();
    const e = entry({ note: 'start' });
    await a.store.putEntries([e]);
    await a.sync.sync(); await b.sync.sync();
    await a.store.putEntries([editEntry({ ...e, dirty: 0 }, { note: 'from A' }, iso(1000))]);
    await a.sync.sync();
    await b.store.putEntries([editEntry({ ...e, dirty: 0 }, { note: 'from B' }, iso(bAt))]); // still waiting when B syncs
    await b.sync.sync();
    await a.sync.sync();
    assert.equal((await b.store.getEntry(e.id))!.note, winner);
    assert.equal((await a.store.getEntry(e.id))!.note, winner);
    assert.equal(mock.state.entries.get(e.id).note, winner);
    assert.equal(b.sync.getState().pending, 0);
    assert.equal(a.sync.getState().pending, 0);
  });
}

test('an older cloud copy never overwrites a newer clean local copy', async () => {
  reset();
  const d = device();
  await d.signIn();
  const fresh = { ...entry({ note: 'fresh' }), updated_at: iso(10_000), dirty: 0 as const };
  await d.store.putEntries([fresh]);
  mock.state.entries.set(fresh.id, { ...fresh, owner_id: mock.state.users.get('me@example.com'), note: 'stale', updated_at: iso(-10_000), synced_at: new Date().toISOString().replace('Z', '000+00:00'), dirty: undefined });
  await d.sync.sync();
  assert.equal((await d.store.getEntry(fresh.id))!.note, 'fresh');
});

test('an expired access token is refreshed once and the request is retried', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  mock.expireAllAccess();
  mock.state.requests.length = 0;
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'idle');
  assert.equal(mock.state.requests.filter((r) => r.includes('grant_type=refresh_token')).length, 1);
  assert.equal(mock.state.entries.size, 1);
});

test('a revoked refresh token signs the phone out and keeps its data', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  mock.state.refresh.clear();
  mock.expireAllAccess();
  await d.sync.sync();
  const s = d.sync.getState();
  assert.equal(s.mode, 'signedout');
  assert.match(s.error ?? '', /sign in again/i);
  assert.equal(await d.store.getMeta('session'), undefined);
  const kept = await d.store.allEntries();
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.dirty, 1);
});

test('offline: nothing is lost, the app says offline, and the next sync catches up', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  d.net.offline = true;
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'offline');
  assert.equal(d.sync.getState().pending, 1);
  assert.equal(mock.state.entries.size, 0);
  d.net.offline = false;
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'idle');
  assert.equal(d.sync.getState().pending, 0);
  assert.equal(mock.state.entries.size, 1);
});

test('data from a different account on this phone blocks sign-in', async () => {
  reset();
  const d = device();
  await d.sync.init();
  await d.store.setMeta('localOwner', '11111111-1111-4111-8111-111111111111');
  await d.sync.requestCode('me@example.com');
  await assert.rejects(d.sync.verifyCode('me@example.com', '123456'), (e: unknown) => e instanceof SyncError && e.kind === 'owner-mismatch');
  assert.equal(await d.store.getMeta('session'), undefined);
});

test('more than one page of entries is pulled completely', async () => {
  reset();
  const a = device();
  await a.signIn();
  const uid = mock.state.users.get('me@example.com')!;
  for (let i = 0; i < 2300; i++) {
    const e = entry({ amount: 1 + (i % 50) });
    mock.state.entries.set(e.id, { ...e, owner_id: uid, dirty: undefined, synced_at: new Date(Date.now() + i).toISOString().replace('Z', '000+00:00') });
  }
  await a.sync.sync();
  assert.equal((await a.store.allEntries()).length, 2300);
  assert.ok(mock.state.requests.filter((r) => r.includes('/rest/v1/entries?')).length >= 3);
});

test('once it has seen the cloud copy, later syncs ask only for recent changes', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  await d.sync.sync(); // pulls first (nothing there yet), then pushes
  await d.sync.sync(); // first pull that sees the data: reads everything once and remembers where it got to
  mock.state.requests.length = 0;
  await d.sync.sync();
  const pull = mock.state.requests.find((r) => r.startsWith('GET /rest/v1/entries'))!;
  assert.match(pull, /synced_at=gte\./);
});

test('server errors show the message and the next sync recovers', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  mock.state.failNext = { status: 500, body: { message: 'boom' } };
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'error');
  assert.equal(d.sync.getState().error, 'boom');
  assert.equal(d.sync.getState().pending, 1);
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'idle');
  assert.equal(d.sync.getState().error, null);
});

test('server rows that fail validation are ignored, not trusted', async () => {
  reset();
  const d = device();
  await d.signIn();
  const uid = mock.state.users.get('me@example.com')!;
  const bad = { ...entry(), amount: -5, owner_id: uid, dirty: undefined, synced_at: iso().replace('Z', '000+00:00') };
  const good = { ...entry({ note: 'ok' }), owner_id: uid, dirty: undefined, synced_at: iso().replace('Z', '001+00:00') };
  mock.state.entries.set(bad.id, bad);
  mock.state.entries.set(good.id, good);
  await d.sync.sync();
  const all = await d.store.allEntries();
  assert.equal(all.length, 1);
  assert.equal(all[0]!.note, 'ok');
});

test('another account cannot read or overwrite these entries', async () => {
  reset();
  const me = device('me@example.com'); const other = device('other@example.com');
  await me.signIn(); await other.signIn();
  const e = entry({ note: 'mine' });
  await me.store.putEntries([e]);
  await me.sync.sync();
  await other.sync.sync();
  assert.equal((await other.store.allEntries()).length, 0);
  // the other account tries to push a row with the same id
  await other.store.putEntries([{ ...e, note: 'taken over', owner_id: null, dirty: 1 }]);
  await other.sync.sync();
  assert.equal(other.sync.getState().mode, 'error');
  assert.equal(mock.state.entries.get(e.id).note, 'mine');
});

test('signing out stops syncing; erasing wipes the phone', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry()]);
  await d.sync.signOut();
  assert.equal(d.sync.getState().mode, 'signedout');
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 0); // nothing pushed while signed out
  assert.equal((await d.store.allEntries()).length, 1);
  await d.sync.eraseAll();
  assert.equal((await d.store.allEntries()).length, 0);
  assert.equal(await d.store.getMeta('localOwner'), undefined);
});

test('erasing while a sync is running waits for it, so nothing is written back afterwards', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries([entry(), entry(), entry(), entry()]);
  await d.sync.sync();
  await d.sync.sync(); // everything uploaded and the pull cursor stored
  let i = 0; // make three server rows look old, so a pull that uses the cursor would never fetch them again
  for (const r of mock.state.entries.values()) if (i++ < 3) r.synced_at = new Date(Date.now() - 86400000).toISOString().replace('Z', '000+00:00');
  let release!: () => void;
  d.net.holdPull = new Promise<void>((r) => { release = r; });
  const running = d.sync.sync();
  await new Promise((r) => setTimeout(r, 30));
  const erasing = d.sync.eraseAll(); // must wait for the sync that is still waiting for its response
  await new Promise((r) => setTimeout(r, 30));
  release();
  await Promise.all([running, erasing]);
  assert.equal((await d.store.allEntries()).length, 0);
  assert.equal(await d.store.getMeta('pullCursor'), undefined);
  assert.equal(await d.store.getMeta('lastSync'), undefined);
  assert.equal(d.sync.getState().mode, 'signedout');
  await d.signIn();
  await d.sync.sync();
  assert.equal((await d.store.allEntries()).length, 4); // the whole history comes back, nothing hidden by an old cursor
});

test('rows edited on another phone while a long pull is paging are not skipped', async () => {
  reset();
  const d = device();
  await d.signIn();
  const uid = mock.state.users.get('me@example.com')!;
  const ids: string[] = [];
  for (let i = 0; i < 2300; i++) {
    const e = entry({ amount: 1 + (i % 50) });
    ids.push(e.id);
    mock.state.entries.set(e.id, { ...e, owner_id: uid, dirty: undefined, synced_at: new Date(Date.now() - 60000 + i).toISOString().replace('Z', '000+00:00') });
  }
  let pages = 0;
  d.net.afterGet = () => {
    if (++pages !== 1) return;
    for (const id of ids.slice(0, 3)) { // another phone edits three early rows right after page 1 was served
      const r = mock.state.entries.get(id);
      r.note = 'edited elsewhere';
      r.updated_at = new Date(Date.now() + 5000).toISOString();
      r.synced_at = new Date().toISOString().replace('Z', '999+00:00');
    }
  };
  await d.sync.sync();
  assert.equal((await d.store.allEntries()).length, 2300);
  for (const id of ids.slice(0, 3)) assert.equal((await d.store.getEntry(id))!.note, 'edited elsewhere');
});

test('one refused row does not block the rest of the batch', async () => {
  reset();
  const d = device();
  await d.signIn();
  const bad = { ...entry(), category: '' }; // the database refuses an empty category
  await d.store.putEntries([entry({ note: 'a' }), bad, entry({ note: 'b' })]);
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 2);
  assert.equal(d.sync.getState().mode, 'error');
  assert.equal(d.sync.getState().pending, 1);
  assert.equal((await d.store.getEntry(bad.id))!.dirty, 1);
});

test('signing out asks the server to end this phone only', async () => {
  reset();
  const d = device();
  await d.signIn();
  mock.state.requests.length = 0;
  await d.sync.signOut();
  assert.ok(mock.state.requests.includes('POST /auth/v1/logout?scope=local'), mock.state.requests.join(' | '));
});

test('a payment restored from another account gets a fresh id instead of clashing with that account', async () => {
  reset();
  const x = device('x@example.com'); const y = device('y@example.com');
  await x.signIn(); await y.signIn();
  const e = entry({ note: 'x private' });
  await x.store.putEntries([e]);
  await x.sync.sync();
  const xRow = (await x.store.getEntry(e.id))!; // carries X's owner_id now
  await y.store.putEntries([{ ...xRow, dirty: 1 }]); // Y restores X's backup: same id, owner X
  await y.sync.sync();
  assert.equal(y.sync.getState().mode, 'idle');
  assert.equal(mock.state.entries.size, 2);
  assert.equal(mock.state.entries.get(e.id).owner_id, mock.state.users.get('x@example.com')); // X's row untouched
  const mine = await y.store.allEntries();
  assert.equal(mine.length, 1);
  assert.notEqual(mine[0]!.id, e.id);
  assert.equal(mine[0]!.dirty, 0);
});

test('a newer edit pushed by another phone mid-sync is not overwritten, and the phones converge', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  const e = entry({ note: 'start' });
  await a.store.putEntries([e]);
  await a.sync.sync(); await b.sync.sync();
  await a.store.putEntries([editEntry((await a.store.getEntry(e.id))!, { note: 'from A (older)' }, iso(1000))]);
  await b.store.putEntries([editEntry((await b.store.getEntry(e.id))!, { note: 'from B (newer)' }, iso(2000))]);
  a.net.beforePost = async () => { await b.sync.sync(); }; // B's push lands between A's pull and A's push
  await a.sync.sync();
  assert.equal(mock.state.entries.get(e.id).note, 'from B (newer)'); // the older write was ignored
  await a.sync.sync(); // A now pulls B's version
  assert.equal((await a.store.getEntry(e.id))!.note, 'from B (newer)');
  assert.equal((await b.store.getEntry(e.id))!.note, 'from B (newer)');
  assert.equal(a.sync.getState().pending, 0);
});

// ------------------------------------------------------------------ Release 2: groups, shared expenses, settlements
import { groupBalances, makeSettlement } from '../../src/core/groups.ts';
import type { Group, Invite, Member, Settlement } from '../../src/core/groups.ts';

type Dev = ReturnType<typeof device>;
const uidOf = async (d: Dev): Promise<string> => (await d.store.getMeta<{ user_id: string }>('session'))!.user_id;
const groupsOf = async (d: Dev) => (await d.store.getMeta<Group[]>('groups')) ?? [];
const membersOf = async (d: Dev) => (await d.store.getMeta<Member[]>('members')) ?? [];
const codeOf = async (d: Dev, gid: string) => (await d.store.getMeta<Invite[]>('invites'))!.find((i) => i.group_id === gid)!.code;
const shared = (gid: string, payer: string, shares: Record<string, number>, over: Partial<Parameters<typeof makeEntry>[0]> = {}): Entry =>
  entry({ amount: Object.values(shares).reduce((a, v) => a + Math.round(v * 100), 0) / 100, category: 'Dinner', group: { group_id: gid, paid_by: payer, shares }, ...over });

// A is the admin of a new group; B has joined it.
async function twoInAGroup() {
  reset();
  const a = device('a@example.com'); const b = device('b@example.com');
  await a.signIn(); await b.signIn();
  const gid = await a.sync.createGroup('Home', 'family', 'Asha');
  await b.sync.joinGroup(await codeOf(a, gid), 'Ravi');
  await a.sync.sync();
  return { a, b, gid, A: await uidOf(a), B: await uidOf(b) };
}

test('creating and joining a group: both phones see the group and its members; only the admin sees the code', async () => {
  const { a, b, gid } = await twoInAGroup();
  assert.deepEqual((await groupsOf(a)).map((g) => [g.name, g.kind]), [['Home', 'family']]);
  assert.deepEqual((await membersOf(a)).map((m) => [m.display_name, m.role]).sort(), [['Asha', 'admin'], ['Ravi', 'member']]);
  assert.equal((await groupsOf(b))[0]!.id, gid);
  assert.equal(((await b.store.getMeta<Invite[]>('invites')) ?? []).length, 0, 'a plain member never gets the code');
  assert.equal((await membersOf(b)).length, 2);
});

test('a wrong or reused-after-reset code is refused with the server\'s message', async () => {
  const { a, b, gid } = await twoInAGroup();
  const c = device('c@example.com'); await c.signIn();
  await assert.rejects(c.sync.joinGroup('000000000000', 'Cee'), /not valid or has expired/);
  const old = await codeOf(a, gid);
  await a.sync.resetInvite(gid);
  assert.notEqual(await codeOf(a, gid), old);
  await assert.rejects(c.sync.joinGroup(old, 'Cee'), /not valid or has expired/);
  await assert.rejects(b.sync.resetInvite(gid), /admin/i);
  assert.equal((await groupsOf(c)).length, 0);
});

test('a shared expense reaches the other member, who holds it read-only and never sends it back', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const e = shared(gid, A, { [A]: 50, [B]: 50 });
  await a.store.putEntries([e]);
  await a.sync.sync(); await b.sync.sync();
  const got = (await b.store.allEntries()).find((x) => x.id === e.id)!;
  assert.equal(got.owner_id, A);
  assert.equal(got.group_id, gid);
  assert.deepEqual(got.shares, { [A]: 50, [B]: 50 });
  assert.equal(got.dirty, 0);
  b.net.offline = false;
  const before = mock.state.requests.length;
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
  assert.equal(b.sync.getState().pending, 0, "someone else's expense is not B's to upload");
  assert.ok(!mock.state.requests.slice(before).some((r) => r.startsWith('POST /rest/v1/entries')), 'nothing was posted for B');
  assert.equal((await b.store.getEntry(e.id))!.dirty, 0);
  // deleting it on A's phone reaches B
  await a.store.mutateEntries([e.id], (cur) => softDelete(cur!, iso(120000)));
  await a.sync.sync();
  await b.store.putEntries([{ ...(await b.store.getEntry(e.id))!, updated_at: '2000-01-01T00:00:00.000Z', dirty: 0, note: 'old' }]);
  await b.sync.sync();
  assert.ok((await b.store.getEntry(e.id))!.deleted_at);
});

test('joining later brings in the expenses that were shared before, although the phone has synced since', async () => {
  reset();
  const a = device('a@example.com'); const b = device('b@example.com');
  await a.signIn(); await b.signIn();
  await b.store.putEntries([entry({ category: 'Own' })]);
  await b.sync.sync();
  await b.store.setMeta('pullCursor', iso(3600000));     // B's phone has read the cloud up to a later time than anything A will write
  const gid = await a.sync.createGroup('Trip', 'trip', 'Asha');
  const A = await uidOf(a);
  const old = shared(gid, A, { [A]: 80 });
  old.created_at = old.updated_at = iso(-86400000);
  await a.store.putEntries([old]);
  await a.sync.sync();
  await new Promise((r) => setTimeout(r, 5));
  await b.sync.joinGroup(await codeOf(a, gid), 'Ravi');
  assert.ok(await b.store.getEntry(old.id), 'B received the expense made before B joined');
});

test('leaving needs a zero balance; afterwards the phone forgets the group but keeps its own expenses', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const owed = shared(gid, A, { [A]: 40, [B]: 60 });                 // B owes A 60
  const mine = shared(gid, B, { [B]: 20 });                            // B paid for B alone
  await a.store.putEntries([owed]); await b.store.putEntries([mine]);
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  await assert.rejects(b.sync.leaveGroup(gid), /Settle up first/);
  assert.equal((await groupsOf(b)).length, 1, 'still a member');
  const pay = makeSettlement({ group_id: gid, from_user: B, to_user: A, amount: 60, settle_date: '2026-11-09' }, B, iso());
  await b.store.putSettlements([pay]);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(Object.fromEntries(Object.entries(groupBalances(gid, await a.store.allEntries(), await a.store.allSettlements())).filter(([, v]) => v)), {}, 'both phones agree the group is settled');
  await b.sync.leaveGroup(gid);
  assert.equal((await groupsOf(b)).length, 0);
  assert.equal((await b.store.allSettlements()).length, 0, "the group's settlements are forgotten");
  const left = await b.store.allEntries();
  assert.deepEqual(left.map((e) => e.id), [mine.id], "A's expense is forgotten, B's own stays");
  await a.sync.sync();
  assert.equal((await a.store.allEntries()).length, 2, 'A still sees both, including the one B made before leaving');
});

test('an admin can remove a member who has settled up; the removed phone drops the group on its next sync', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  await a.store.putEntries([shared(gid, A, { [A]: 10 })]);
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.allEntries()).length, 1);
  await a.sync.removeMember(gid, B);
  await b.sync.sync();
  assert.equal((await groupsOf(b)).length, 0);
  assert.equal((await b.store.allEntries()).length, 0);
  await assert.rejects(b.sync.joinGroup('000000000000', 'x'));
});

test('an expense made offline in a group the phone has since been removed from is not sent, and does not block syncing', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  b.net.offline = true;
  const stranded = shared(gid, B, { [B]: 30 });
  await b.store.putEntries([stranded, entry({ category: 'Own' })]);
  await a.sync.removeMember(gid, B);                     // B owed nothing, so B can be removed
  b.net.offline = false;
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
  assert.equal(b.sync.getState().pending, 0, 'the stranded expense is not counted as waiting');
  assert.ok(mock.state.entries.has((await b.store.allEntries()).find((e) => e.category === 'Own')!.id), 'B\'s private payment did go up');
  assert.ok(!mock.state.entries.has(stranded.id));
  void A;
});

test('a settlement travels to the other member and a refused one does not block the rest', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const ok = makeSettlement({ group_id: gid, from_user: B, to_user: A, amount: 25, settle_date: '2026-11-09' }, B, iso());
  await b.store.putSettlements([ok]);
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual((await a.store.allSettlements()).map((x) => [x.amount, x.from_user === B]), [[25, true]]);
  assert.equal((await b.store.allSettlements())[0]!.dirty, 0);
  // A settlement between two other people is refused; the valid one beside it still goes up.
  const bad = makeSettlement({ group_id: gid, from_user: A, to_user: B, amount: 5, settle_date: '2026-11-09' }, B, iso());
  bad.from_user = A; bad.to_user = A; // not a valid pair at all
  const good = makeSettlement({ group_id: gid, from_user: B, to_user: A, amount: 5, settle_date: '2026-11-10' }, B, iso());
  await b.store.putSettlements([bad as Settlement, good]);
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'error', 'the refusal is reported');
  assert.ok(mock.state.settlements.has(good.id), 'the valid settlement was sent despite the refused one');
  assert.ok(!mock.state.settlements.has(bad.id));
});

test('an expense restored from another account becomes a private payment, whatever group it came from', async () => {
  const { a, gid, A } = await twoInAGroup();
  const foreign = { ...shared(gid, A, { [A]: 90 }), owner_id: '99999999-9999-4999-8999-999999999999', dirty: 1 as const };
  await a.store.putEntries([foreign]);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  const copy = [...mock.state.entries.values()].filter((e) => e.id !== foreign.id && e.amount === 90);
  assert.equal(copy.length, 1);
  assert.equal(copy[0]!.group_id, null);
  assert.equal(copy[0]!.shares, null);
  assert.equal(copy[0]!.owner_id, A);
});

test('group rows from the server that fail validation are ignored, and erasing the phone wipes the group data', async () => {
  const { a, b, gid } = await twoInAGroup();
  mock.state.groups.set('not-a-uuid', { id: 'not-a-uuid', name: 'x', kind: 'trip' });
  mock.state.members.set(`${gid}|bad`, { group_id: gid, user_id: 'bad', display_name: 'x', role: 'member', left_at: null });
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
  assert.deepEqual((await groupsOf(b)).map((g) => g.id), [gid]);
  assert.equal((await membersOf(b)).length, 2);
  await a.store.putSettlements([makeSettlement({ group_id: gid, from_user: await uidOf(a), to_user: await uidOf(b), amount: 1, settle_date: '2026-11-09' }, await uidOf(a), iso())]);
  await a.sync.eraseAll();
  assert.equal((await a.store.allSettlements()).length, 0);
  assert.equal(await a.store.getMeta('groups'), undefined);
});

test("someone else's settlement on this phone is never sent, even if it were marked as changed", async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const theirs = makeSettlement({ group_id: gid, from_user: A, to_user: B, amount: 10, settle_date: '2026-11-09' }, A, iso());
  await a.store.putSettlements([theirs]);
  await a.sync.sync(); await b.sync.sync();
  assert.equal((await b.store.allSettlements()).length, 1);
  await b.store.mutateSettlements([theirs.id], (cur) => ({ ...cur!, amount: 999, updated_at: iso(60000), dirty: 1 }));
  await b.sync.refreshPending();
  assert.equal(b.sync.getState().pending, 0);
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
  assert.equal(mock.state.settlements.get(theirs.id).amount, 10);
});

// ------------------------------------------------------------------ Release 3: receipt photos, history, my-share link
import { makeReceipt, markDeleted, needsPurge } from '../../src/core/receipts.ts';
import type { Receipt } from '../../src/core/receipts.ts';

const jpeg = (bytes: number) => new Blob([new Uint8Array(bytes).fill(255)], { type: 'image/jpeg' });
const receiptsOf = (d: Dev) => d.store.allReceipts();
const photo = async (d: Dev, entryId: string, bytes = 4000, withBlob = true): Promise<Receipt> => {
  const r = makeReceipt(entryId, await uidOf(d), bytes, iso());
  await d.store.putReceipts([r]);
  if (withBlob) await d.store.putBlob(r.id, jpeg(bytes));
  return r;
};

test('a photo goes up (row, then file, then marked uploaded) and a group member can fetch it, a stranger cannot', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const c = device('c@example.com'); await c.signIn();
  const e = shared(gid, A, { [A]: 50, [B]: 50 });
  await a.store.putEntries([e]);
  const r = await photo(a, e.id, 4321);
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 2, 'the payment and its photo wait');
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.equal(a.sync.getState().pending, 0);
  assert.equal(mock.state.objects.get(r.path)!.bytes, 4321, 'the file is in storage');
  const server = mock.state.receipts.get(r.id);
  assert.ok(server.uploaded_at, 'the cloud knows it is uploaded');
  const mine = (await receiptsOf(a))[0]!;
  assert.deepEqual([mine.dirty, !!mine.uploaded_at], [0, true]);

  await b.sync.sync();
  const seen = (await receiptsOf(b))[0]!;
  assert.equal(seen.owner_id, A);
  assert.equal(await b.store.getBlob(r.id), undefined, 'not downloaded until it is looked at');
  const blob = await b.sync.receiptBlob(seen);
  assert.equal(blob.size, 4321);
  assert.ok(await b.store.getBlob(r.id), 'kept for next time');

  await c.sync.sync();
  assert.equal((await receiptsOf(c)).length, 0, 'a stranger sees no photo rows');
  await assert.rejects(c.sync.receiptBlob({ ...seen, uploaded_at: iso() }), /not available/);
});

test('the photo of a private payment is not shown to the group', async () => {
  const { a, b } = await twoInAGroup();
  const priv = entry({ category: 'Rent' });
  await a.store.putEntries([priv]);
  await photo(a, priv.id);
  await a.sync.sync(); await b.sync.sync();
  assert.equal(mock.state.receipts.size, 1);
  assert.equal((await receiptsOf(b)).length, 0);
});

test('offline, a photo waits and is counted; when the connection returns the payment, its row and its file all go up', async () => {
  reset();
  const a = device(); await a.signIn();
  a.net.offline = true;
  const e = entry();
  await a.store.putEntries([e]);
  const r = await photo(a, e.id);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'offline');
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 2);
  a.net.offline = false;
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  assert.ok(mock.state.objects.has(r.path) && mock.state.receipts.get(r.id).uploaded_at);
});

test('deleting a photo removes its file, and the other member drops it and its cached picture', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const e = shared(gid, A, { [A]: 10, [B]: 10 });
  await a.store.putEntries([e]);
  const r = await photo(a, e.id);
  await a.sync.sync(); await b.sync.sync();
  await b.sync.receiptBlob((await receiptsOf(b))[0]!);
  assert.ok(await b.store.getBlob(r.id));

  await a.store.mutateReceipts([r.id], (cur) => markDeleted(cur!, iso()));
  await a.sync.sync();
  assert.equal(mock.state.objects.has(r.path), false, 'the file was removed through the Storage API');
  const server = mock.state.receipts.get(r.id);
  assert.ok(server.deleted_at && server.purged_at);
  assert.equal(await a.store.getBlob(r.id), undefined);
  assert.equal(a.sync.getState().pending, 0);

  await b.sync.sync();
  assert.ok((await receiptsOf(b))[0]!.deleted_at);
  assert.equal(await b.store.getBlob(r.id), undefined);
});

test("deleting the payment deletes its photos in the cloud, and the owner's phone then removes the files", async () => {
  const { a, gid, A, B } = await twoInAGroup();
  const e = shared(gid, A, { [A]: 10, [B]: 10 });
  await a.store.putEntries([e]);
  const r = await photo(a, e.id);
  await a.sync.sync();
  assert.ok(mock.state.objects.has(r.path));
  await a.store.mutateEntries([e.id], (cur) => softDelete(cur!, iso(5000)));
  await a.sync.sync();                                   // pushes the delete; the server marks the photo deleted
  assert.ok(mock.state.receipts.get(r.id).deleted_at);
  await a.sync.sync();                                   // pulls that, then removes the file
  assert.equal(mock.state.objects.has(r.path), false);
  assert.ok(mock.state.receipts.get(r.id).purged_at);
  assert.ok(!needsPurge((await receiptsOf(a))[0]!, A));
});

test('a picture that is no longer on the phone and never went up is dropped, not retried for ever', async () => {
  reset();
  const a = device(); await a.signIn();
  const e = entry();
  await a.store.putEntries([e]);
  const r = await photo(a, e.id, 1000, false);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  const row = (await receiptsOf(a))[0]!;
  assert.ok(row.deleted_at && row.purged_at);
  assert.equal(mock.state.objects.has(r.path), false);
  assert.equal(a.sync.getState().pending, 0);
});

test('a refused upload is reported and does not stop the other photo', async () => {
  reset();
  const a = device(); await a.signIn();
  const e = entry();
  await a.store.putEntries([e]);
  const big = makeReceipt(e.id, await uidOf(a), 1000, iso());          // declared small, but the file is over 1 MB
  await a.store.putReceipts([big]);                                      // first in line, so the photo after it must still go up
  await a.store.putBlob(big.id, jpeg(1_048_577));
  const fine = await photo(a, e.id, 2000);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'error');
  assert.match(a.sync.getState().error ?? '', /maximum allowed size/);
  assert.ok(mock.state.objects.has(fine.path), 'the other photo went up');
  assert.ok(!mock.state.objects.has(big.path));
});

test('an upload that finds the file already there counts as done', async () => {
  reset();
  const a = device(); await a.signIn();
  const e = entry();
  await a.store.putEntries([e]);
  const r = await photo(a, e.id, 1500);
  mock.state.objects.set(r.path, { bytes: 1500, owner: await uidOf(a), type: 'image/jpeg', data: Buffer.alloc(1500) });
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.ok((await receiptsOf(a))[0]!.uploaded_at);
});

test('photo rows from the server that fail validation are ignored', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const e = shared(gid, A, { [A]: 5, [B]: 5 });
  await a.store.putEntries([e]); await a.sync.sync();
  const now = iso();
  mock.state.receipts.set('00000000-0000-4000-8000-0000000000e1', { id: '00000000-0000-4000-8000-0000000000e1', entry_id: e.id, owner_id: A, path: `${A}/other.jpg`, bytes: 10, created_at: now, updated_at: now, uploaded_at: null, deleted_at: null, purged_at: null, synced_at: now });
  mock.state.receipts.set('00000000-0000-4000-8000-0000000000e2', { id: '00000000-0000-4000-8000-0000000000e2', entry_id: e.id, owner_id: A, path: `${A}/00000000-0000-4000-8000-0000000000e2.jpg`, bytes: 99999999, created_at: now, updated_at: now, uploaded_at: null, deleted_at: null, purged_at: null, synced_at: now });
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
  assert.equal((await receiptsOf(b)).length, 0);
});

test("leaving a group forgets the other people's photos and the pictures cached for them", async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const e = shared(gid, A, { [A]: 10 });
  await a.store.putEntries([e]);
  const r = await photo(a, e.id);
  await a.sync.sync(); await b.sync.sync();
  await b.sync.receiptBlob((await receiptsOf(b))[0]!);
  assert.ok(await b.store.getBlob(r.id));
  await a.sync.removeMember(gid, B);
  await b.sync.sync();
  assert.equal((await receiptsOf(b)).length, 0);
  assert.equal(await b.store.getBlob(r.id), undefined);
});

test('the history of a shared expense is fetched for members only', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const c = device('c@example.com'); await c.signIn();
  const e = shared(gid, A, { [A]: 50, [B]: 50 });
  await a.store.putEntries([e]);
  await a.sync.sync();
  await a.store.mutateEntries([e.id], (cur) => editEntry(cur!, { note: 'with tip' }, iso(5000)));
  await a.sync.sync();
  const rows = await b.sync.fetchHistory(e.id);
  assert.deepEqual(rows.map((r) => r.kind), ['edited', 'created'], 'newest first');
  assert.equal(rows[0]!.changes.note.to, 'with tip');
  assert.equal(rows[0]!.changed_by, A);
  assert.deepEqual(await c.sync.fetchHistory(e.id), [], 'a stranger gets nothing');
});

test('the my-share link travels with the payment to the other phone', async () => {
  reset();
  const a = device(); const a2 = device();
  await a.signIn(); await a2.signIn();
  const src = '10000000-0000-4000-8000-0000000000aa';
  const e = entry({ shareOf: src });
  await a.store.putEntries([e]);
  await a.sync.sync(); await a2.sync.sync();
  assert.equal(mock.state.entries.get(e.id).share_of, src);
  assert.equal((await a2.store.getEntry(e.id))!.share_of, src);
});

// ------------------------------------------------------------------ Release 4: categories and budgets made in the app
import { addCategory, categoryList, removeCategory, setBudget } from '../../src/core/categories.ts';
import type { Mine } from '../../src/core/categories.ts';
import type { MineBlock } from '../../src/data/sync.ts';

const mineOf = async (d: ReturnType<typeof device>): Promise<Mine> => (await d.store.getMeta<MineBlock>('mine'))?.items ?? {};
const change = (d: ReturnType<typeof device>, f: (m: Mine) => Mine) =>
  d.store.mutateMeta<MineBlock>('mine', (cur) => ({ items: f(cur?.items ?? {}), dirty: 1 }));
const add = (name: string, group: 'Spending' | 'Family' = 'Spending', at = iso()) => (m: Mine): Mine => {
  const r = addCategory(m, categoryList(m), name, group, at);
  assert.ok(r.ok);
  return r.ok ? r.mine : m;
};
const budget = (name: string, amount: number, at = iso()) => (m: Mine): Mine => setBudget(m, categoryList(m).find((c) => c.name === name)!, amount, at);

test('own categories and budgets travel between phones, and nothing is left waiting', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await change(a, add('Gym'));
  await change(a, budget('Rent', 9000));
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 1, 'one block waits to upload');
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  assert.equal((await a.store.getMeta<MineBlock>('mine'))!.dirty, 0);
  await b.sync.sync();
  const got = categoryList(await mineOf(b));
  assert.ok(got.some((c) => c.name === 'Gym' && c.source === 'mine'));
  assert.equal(got.find((c) => c.name === 'Rent')?.budget, 9000);
  assert.equal((await b.store.getMeta<MineBlock>('mine'))!.dirty, 0);
  assert.equal(b.sync.getState().pending, 0);
});

test('two phones adding different categories offline both keep both', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await a.sync.sync(); await b.sync.sync();
  await change(a, add('Gym', 'Spending', iso(-3000)));
  await change(b, add('Pets', 'Family', iso(-2000)));
  await a.sync.sync();   // the cloud now holds Gym only
  await b.sync.sync();   // B merges Gym in and sends Gym + Pets
  await a.sync.sync();
  for (const d of [a, b]) {
    const names = categoryList(await mineOf(d)).map((c) => c.name);
    assert.ok(names.includes('Gym') && names.includes('Pets'), 'both categories on both phones');
  }
  assert.equal(a.sync.getState().pending + b.sync.getState().pending, 0);
});

test('the latest change to a category wins, and a removal reaches the other phone', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await change(a, add('Gym', 'Spending', iso(-9000)));
  await change(a, budget('Rent', 100, iso(-9000)));
  await a.sync.sync(); await b.sync.sync();
  await change(b, budget('Rent', 250, iso(-2000)));
  await change(a, budget('Rent', 175, iso(-6000)));   // older than B's change
  await change(a, (m) => removeCategory(m, categoryList(m).find((c) => c.name === 'Gym')!, iso(-1000)));
  await b.sync.sync(); await a.sync.sync(); await b.sync.sync();
  for (const d of [a, b]) {
    const l = categoryList(await mineOf(d));
    assert.equal(l.find((c) => c.name === 'Rent')?.budget, 250, "B's later budget won on both phones");
    assert.ok(!l.some((c) => c.name === 'Gym'), 'the removal reached both phones');
  }
});

test('a change made while the categories are being pushed stays waiting and goes out next', async () => {
  reset();
  const a = device();
  await a.signIn();
  await change(a, add('Gym'));
  a.net.beforeBlockPost = async () => { await change(a, add('Pets', 'Family')); };
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 1, 'the second change was not counted as uploaded');
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  const cloud = [...mock.state.plans.values()].find((p) => p.block === 'categories')!.payload.items as Mine;
  assert.deepEqual(Object.keys(cloud).sort(), ['gym', 'pets']);
});

test('category rows from the server that fail validation are ignored, and another account cannot read them', async () => {
  reset();
  const a = device('a@example.com'); const x = device('x@example.com');
  await a.signIn(); await x.signIn();
  const uid = [...mock.state.users.values()][0]!;
  mock.state.plans.set(`${uid}|categories`, { block: 'categories', imported_at: iso(), payload: {
    v: 1, items: { gym: { n: 'Gym', g: 'Spending', b: 5, x: 0, t: iso() }, bad: { n: 'Bad', g: 'Nope', b: 5, x: 0, t: iso() }, '__proto__': { n: 'x', g: 'Spending', b: 0, x: 0, t: iso() } },
  } });
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.deepEqual(Object.keys(await mineOf(a)), ['gym']);
  await x.sync.sync();
  assert.deepEqual(await mineOf(x), {}, "another account sees nothing of A's categories");
});

// ------------------------------------------------------------------ Release 5: email and password, and sessions
const PW = 'correct horse battery';
const pwDevice = async (email = 'pw@example.com') => { const d = device(email); await d.sync.init(); return d; };

test('create an account with a password, sign out, and sign in again with it', async () => {
  reset();
  const a = await pwDevice();
  assert.equal(await a.sync.signUp('pw@example.com', PW), 'signed-in');
  assert.equal(a.sync.getState().mode, 'idle');
  assert.equal(a.sync.getState().email, 'pw@example.com');
  assert.ok(await a.store.getMeta('session'));
  assert.equal(await a.store.getMeta<string>('localOwner'), [...mock.state.users.values()][0]);
  assert.equal(JSON.stringify(await a.store.getMeta('session')).includes(PW), false, 'the password is never kept on the phone');

  await a.sync.signOut();
  assert.equal(a.sync.getState().mode, 'signedout');
  await assert.rejects(a.sync.signInWithPassword('pw@example.com', 'wrong password!'), /email or password is not right/);
  assert.equal(a.sync.getState().mode, 'signedout', 'a wrong password changes nothing');
  await assert.rejects(a.sync.signInWithPassword('nobody@example.com', PW), /email or password is not right/, 'the same message for an unknown address');
  await a.sync.signInWithPassword('pw@example.com', PW);
  assert.equal(a.sync.getState().mode, 'idle');
});

test('a weak password or a bad email is refused before anything is sent', async () => {
  reset();
  const a = await pwDevice();
  const before = mock.state.requests.length;
  await assert.rejects(a.sync.signUp('pw@example.com', 'short'), /at least 10/);
  await assert.rejects(a.sync.signUp('pw@example.com', 'pw@example.com'), /email/);
  await assert.rejects(a.sync.signUp('not an email', PW), /valid email/);
  await assert.rejects(a.sync.signInWithPassword('pw@example.com', ''), /Enter your password/);
  assert.equal(mock.state.requests.length, before, 'no request went out');
});

test('with email confirmation on, sign-up waits for the link and sign-in is refused until then', async () => {
  reset();
  mock.state.confirmSignups = true;
  const a = await pwDevice();
  assert.equal(await a.sync.signUp('pw@example.com', PW), 'confirm');
  assert.equal(a.sync.getState().mode, 'signedout');
  assert.equal(await a.store.getMeta('session'), undefined);
  await assert.rejects(a.sync.signInWithPassword('pw@example.com', PW), /Confirm your email/);
  mock.state.unconfirmed.clear(); // the person opened the link
  await a.sync.signInWithPassword('pw@example.com', PW);
  assert.equal(a.sync.getState().mode, 'idle');
  // signing up again with a known address looks the same as a new one, so nothing leaks about who has an account
  const b = await pwDevice('other@example.com');
  mock.state.confirmSignups = true;
  assert.equal(await b.sync.signUp('pw@example.com', 'another long phrase'), 'confirm');
  await assert.rejects(b.sync.signInWithPassword('pw@example.com', 'another long phrase'), /email or password is not right/, "the other person's password does not work");
});

test('an address that already has an account, closed sign-ups and the service rate limit give readable messages', async () => {
  reset();
  const a = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  const b = await pwDevice('pw@example.com');
  await assert.rejects(b.sync.signUp('pw@example.com', 'another long phrase'), /already an account/);
  mock.state.signupsOpen = false;
  await assert.rejects(b.sync.signUp('new@example.com', PW), /switched off/);
  mock.state.signupsOpen = true;
  mock.state.failNext = { status: 429, body: { code: 429, error_code: 'over_request_rate_limit', msg: 'Request rate limit reached' } };
  await assert.rejects(b.sync.signInWithPassword('pw@example.com', PW), /Too many tries/);
  await b.sync.signInWithPassword('pw@example.com', PW); // the next one goes through
});

test('a password can be set after a code sign-in, changed, and the new one works on another phone', async () => {
  reset();
  const a = device('code@example.com');
  await a.signIn(); // by emailed code, as the first accounts were made
  await assert.rejects(a.sync.changePassword('short'), /at least 10/);
  await assert.rejects(a.sync.changePassword('code@example.com'), /email/);
  await a.sync.changePassword(PW);
  await assert.rejects(a.sync.changePassword(PW), /different from the current/);
  const b = await pwDevice('code@example.com');
  await b.sync.signInWithPassword('code@example.com', PW);
  assert.equal(await b.store.getMeta<string>('localOwner'), await a.store.getMeta<string>('localOwner'), 'same account on both phones');
  await a.sync.changePassword('a second long phrase');
  await b.sync.signOut();
  await assert.rejects(b.sync.signInWithPassword('code@example.com', PW), /email or password is not right/, 'the old password stopped working');
  await b.sync.signInWithPassword('code@example.com', 'a second long phrase');
});

test('a phone holding another account\'s data refuses a password sign-in to a different account', async () => {
  reset();
  const a = await pwDevice('first@example.com');
  await a.sync.signUp('first@example.com', PW);
  await a.sync.signOut(); // signing out keeps the data on the phone
  const other = await pwDevice('second@example.com');
  await other.sync.signUp('second@example.com', PW);
  await assert.rejects(a.sync.signInWithPassword('second@example.com', PW), (e: any) => e instanceof SyncError && e.kind === 'owner-mismatch');
  assert.equal(a.sync.getState().mode, 'signedout');
  await a.sync.signInWithPassword('first@example.com', PW); // its own account is fine
});

test('sign out other devices ends their sessions at their next refresh and keeps this one', async () => {
  reset();
  const a = await pwDevice(); const b = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await b.sync.signInWithPassword('pw@example.com', PW);
  await a.store.putEntries([entry({ note: 'from a' })]);
  await a.sync.sync(); await b.sync.sync();
  await a.sync.signOutOthers();
  assert.equal(a.sync.getState().mode, 'idle', 'this phone stays signed in');
  // and it keeps working past its next token refresh, which only succeeds if its own refresh token survived
  const mine = await a.store.getMeta<any>('session');
  await a.store.setMeta('session', { ...mine, expires_at: 0 });
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.ok(((await a.store.getMeta<any>('session')).expires_at) > Date.now() / 1000, 'a fresh session was issued');

  // the other phone still has an access token that works until it runs out; then its refresh is refused
  const s = await b.store.getMeta<any>('session');
  await b.store.setMeta('session', { ...s, expires_at: 0 });
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'signedout');
  assert.match(b.sync.getState().error ?? '', /expired|sign in again/i);
  assert.equal(await b.store.getMeta('session'), undefined);
  assert.equal((await b.store.allEntries()).length, 1, 'its payments stay on the phone');
  await b.sync.signInWithPassword('pw@example.com', PW); // and it can sign straight back in
  assert.equal(b.sync.getState().mode, 'idle');
});

test('sign out everywhere ends every session including this one, keeps the data, and needs the connection', async () => {
  reset();
  const a = await pwDevice(); const b = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await b.sync.signInWithPassword('pw@example.com', PW);
  await a.store.putEntries([entry()]);
  a.net.offline = true;
  await assert.rejects(a.sync.signOutEverywhere(), (e: any) => e instanceof SyncError && e.kind === 'offline');
  assert.ok(await a.store.getMeta('session'), 'still signed in: the service had not confirmed');
  a.net.offline = false;
  await a.sync.signOutEverywhere();
  assert.equal(a.sync.getState().mode, 'signedout');
  assert.equal(await a.store.getMeta('session'), undefined);
  assert.equal((await a.store.allEntries()).length, 1, 'payments stay on the phone');
  const s = await b.store.getMeta<any>('session');
  await b.store.setMeta('session', { ...s, expires_at: 0 });
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'signedout');
});

test('signing out one phone does not end the same account\'s session on another', async () => {
  reset();
  const a = await pwDevice(); const b = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await b.sync.signInWithPassword('pw@example.com', PW);
  await a.sync.signOut(); // scope local
  const s = await b.store.getMeta<any>('session');
  await b.store.setMeta('session', { ...s, expires_at: 0 }); // force a refresh on b
  await b.sync.sync();
  assert.equal(b.sync.getState().mode, 'idle', b.sync.getState().error ?? '');
});

// ------------------------------------------------------------------ forgot password: a reset link by email
import { parseAuthHash } from '../../src/data/authlink.ts';

const SITE = 'https://example.github.io/money-log/';
const lastLink = () => {
  const l = parseAuthHash(mock.state.recoveries.at(-1)!.hash);
  assert.equal(l?.kind, 'recovery');
  return l as Extract<typeof l, { kind: 'recovery' }>;
};

test('forgot password: ask for a link, open it, choose a new password, and the old one stops working', async () => {
  reset();
  const a = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await a.sync.signOut();
  assert.equal(a.sync.getState().mode, 'signedout');

  await a.sync.requestPasswordReset('pw@example.com', SITE);
  assert.equal(mock.state.recoveries.length, 1);
  assert.equal(mock.state.recoveries[0]!.redirectTo, SITE, 'the link comes back to this site');

  await a.sync.signInWithRecovery(lastLink());
  assert.equal(a.sync.getState().mode, 'idle');
  assert.equal(a.sync.getState().email, 'pw@example.com');
  await a.sync.changePassword('a brand new phrase');

  await a.sync.signOut();
  await assert.rejects(a.sync.signInWithPassword('pw@example.com', PW), /email or password is not right/, 'the old password is gone');
  await a.sync.signInWithPassword('pw@example.com', 'a brand new phrase');
  assert.equal(a.sync.getState().mode, 'idle');
});

test('forgot password answers the same for an address with no account, and sends nothing', async () => {
  reset();
  const a = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await a.sync.signOut();
  await a.sync.requestPasswordReset('nobody@example.com', SITE); // no error: nothing about who has an account is revealed
  assert.equal(mock.state.recoveries.length, 0);
  await assert.rejects(a.sync.requestPasswordReset('not an email', SITE), /valid email/);
  assert.equal(mock.state.requests.filter((r) => r.includes('/recover')).length, 1, 'the bad address never left the phone');
});

test('a dead or made-up reset link signs nobody in and says why', async () => {
  reset();
  const a = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await a.sync.signOut();
  await assert.rejects(
    a.sync.signInWithRecovery({ accessToken: 'at-not-a-real-token', refreshToken: 'rt-not-a-real-token', expiresIn: 3600 }),
    /expired or was already used/,
  );
  assert.equal(a.sync.getState().mode, 'signedout');
  assert.equal(await a.store.getMeta('session'), undefined);
});

test('a reset link for a different account is refused on a phone that still holds the first one\'s data', async () => {
  reset();
  const a = await pwDevice('first@example.com');
  await a.sync.signUp('first@example.com', PW);
  await a.sync.signOut(); // signing out keeps the data on the phone
  const other = await pwDevice('second@example.com');
  await other.sync.signUp('second@example.com', PW);
  await other.sync.requestPasswordReset('second@example.com', SITE);
  await assert.rejects(a.sync.signInWithRecovery(lastLink()), (e: any) => e instanceof SyncError && e.kind === 'owner-mismatch');
  assert.equal(a.sync.getState().mode, 'signedout');
  assert.equal(await a.store.getMeta('session'), undefined);
});

test('forgot password: a rate limit and an address the project\'s email cannot reach give readable messages', async () => {
  reset();
  const a = await pwDevice();
  await a.sync.signUp('pw@example.com', PW);
  await a.sync.signOut();
  mock.state.failNext = { status: 429, body: { code: 429, error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' } };
  await assert.rejects(a.sync.requestPasswordReset('pw@example.com', SITE), /Too many tries/);
  mock.state.failNext = { status: 422, body: { code: 422, error_code: 'email_address_not_authorized', msg: 'Email address "pw@example.com" cannot be used as it is not authorized' } };
  await assert.rejects(a.sync.requestPasswordReset('pw@example.com', SITE), /could not be sent to this address/);
  await a.sync.requestPasswordReset('pw@example.com', SITE); // and the next one goes through
  assert.equal(mock.state.recoveries.length, 1);
});

// ------------------------------------------------------------------ recurring payments (a merged block, like the categories)
import { addRecurring, markHandled } from '../../src/core/recurring.ts';
import type { Recurring } from '../../src/core/recurring.ts';
import type { RecurBlock } from '../../src/data/sync.ts';

const recurOf = async (d: ReturnType<typeof device>): Promise<Recurring> => (await d.store.getMeta<RecurBlock>('recurring'))?.items ?? {};
const changeRecur = (d: ReturnType<typeof device>, f: (r: Recurring) => Recurring) =>
  d.store.mutateMeta<RecurBlock>('recurring', (cur) => ({ items: f(cur?.items ?? {}), dirty: 1 }));
const RID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const addRent = (id: string, at: string) => (r: Recurring): Recurring => {
  const x = addRecurring(r, { category: 'Rent', amount: 20000, day: 5, method: 'UPI', note: '' }, at, id);
  assert.ok(x.ok);
  return x.ok ? x.items : r;
};

test('recurring payments travel between phones, and nothing is left waiting', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeRecur(a, addRent(RID(1), iso()));
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 1, 'one block waits to upload');
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  assert.equal((await a.store.getMeta<RecurBlock>('recurring'))!.dirty, 0);
  assert.ok([...mock.state.plans.values()].some((p) => p.block === 'recurring'), 'stored as its own block in the cloud');
  await b.sync.sync();
  assert.equal((await recurOf(b))[RID(1)]?.c, 'Rent');
  assert.equal((await b.store.getMeta<RecurBlock>('recurring'))!.dirty, 0);
  assert.equal(b.sync.getState().pending, 0);
});

test('a month logged on one phone is not offered again on the other, even after an older edit there', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeRecur(a, addRent(RID(1), iso(-5000)));
  await a.sync.sync(); await b.sync.sync();
  // phone B edits the amount (later), phone A logs November (earlier), both offline
  await changeRecur(b, (r) => ({ ...r, [RID(1)]: { ...r[RID(1)]!, a: 22000, t: iso(-1000) } }));
  await changeRecur(a, (r) => markHandled(r, RID(1), '2026-11', iso(-2000)));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) {
    const it = (await recurOf(d))[RID(1)]!;
    assert.equal(it.a, 22000, 'the later edit won on both phones');
    assert.equal(it.l, '2026-11', 'the logged month survived on both phones');
  }
});

test('recurring payments of another account, and malformed rows from the cloud, are never taken in', async () => {
  reset();
  const a = device('a@example.com'); const x = device('x@example.com');
  await a.signIn(); await x.signIn();
  const uid = [...mock.state.users.values()][0]!;
  await changeRecur(a, addRent(RID(1), iso()));
  await a.sync.sync(); await x.sync.sync();
  assert.deepEqual(await recurOf(x), {}, "another account sees nothing of A's recurring payments");
  mock.state.plans.set(`${uid}|recurring`, { block: 'recurring', imported_at: iso(), payload: { v: 1, items: { [RID(1)]: { id: RID(1), c: 'Rent', a: -5, d: 5, m: null, n: '', x: 0, t: iso(), l: '' }, junk: 5 } } });
  await a.sync.sync();
  assert.equal((await recurOf(a))[RID(1)]?.a, 20000, 'the bad copy was ignored; this phone keeps its good one');
});

// ------------------------------------------------------------------ goals (a merged block of goals and top-ups)
import { addGoal, addTopUp, netNow, topUpsOf } from '../../src/core/goals.ts';
import type { Goals } from '../../src/core/goals.ts';
import type { GoalsBlock } from '../../src/data/sync.ts';

const goalsOf = async (d: ReturnType<typeof device>): Promise<Goals> => (await d.store.getMeta<GoalsBlock>('goals'))?.items ?? {};
const changeGoals = (d: ReturnType<typeof device>, f: (g: Goals) => Goals) =>
  d.store.mutateMeta<GoalsBlock>('goals', (cur) => ({ items: f(cur?.items ?? {}), dirty: 1 }));
const makeGoal = (id: string, at: string) => (g: Goals): Goals => {
  const x = addGoal(g, { name: 'Emergency fund', target: 100000, date: '2027-06-30', saved: 0, category: 'Savings' }, '2026-11-10', at, id);
  assert.ok(x.ok);
  return x.ok ? x.items : g;
};
const topUp = (goal: string, id: string, amount: number, at: string) => (g: Goals): Goals => {
  const x = addTopUp(g, goal, amount, '2026-11-10', '2026-11-10', at, id);
  assert.ok(x.ok);
  return x.ok ? x.items : g;
};

test('goals travel between phones, and nothing is left waiting', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, makeGoal(RID(1), iso()));
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 1, 'one block waits to upload');
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  assert.equal((await a.store.getMeta<GoalsBlock>('goals'))!.dirty, 0);
  assert.ok([...mock.state.plans.values()].some((p) => p.block === 'goals'), 'stored as its own block in the cloud');
  await b.sync.sync();
  assert.equal((await goalsOf(b))[RID(1)]?.k, 'g');
  assert.equal(b.sync.getState().pending, 0);
});

test('top-ups added on two phones at once are both kept', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, makeGoal(RID(1), iso(-5000)));
  await a.sync.sync(); await b.sync.sync();
  await changeGoals(a, topUp(RID(1), RID(2), 100, iso(-2000)));
  await changeGoals(b, topUp(RID(1), RID(3), 200, iso(-1000)));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) assert.deepEqual(topUpsOf(await goalsOf(d), RID(1)).map((t) => t.a).sort((x, y) => x - y), [100, 200]);
});

test('net worth updates made on two phones travel with the goals and both are kept', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  const upd = (id: string, amount: number, day: string, at: string) => (items: Goals): Goals => ({ ...items, [id]: { id, k: 'n', a: amount, d: day, x: 0, t: at } });
  await changeGoals(a, upd(RID(10), 600000, '2026-11-01', iso(-3000)));
  await changeGoals(b, upd(RID(11), 621302, '2026-11-10', iso(-1000)));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) {
    const got = await goalsOf(d);
    assert.deepEqual(Object.keys(got).sort(), [RID(10), RID(11)].sort());
    assert.equal(netNow(got)!.value, 621302);
    assert.equal(netNow(got)!.change, 21302);
  }
  assert.equal(a.sync.getState().pending, 0);
});

test('goals of another account, and malformed rows from the cloud, are never taken in', async () => {
  reset();
  const a = device('a@example.com'); const x = device('x@example.com');
  await a.signIn(); await x.signIn();
  const uid = [...mock.state.users.values()][0]!;
  await changeGoals(a, makeGoal(RID(1), iso()));
  await a.sync.sync(); await x.sync.sync();
  assert.deepEqual(await goalsOf(x), {}, "another account sees nothing of A's goals");
  mock.state.plans.set(`${uid}|goals`, { block: 'goals', imported_at: iso(), payload: { v: 1, items: { [RID(1)]: { id: RID(1), k: 'g', n: 'Bad', a: -10, d: '2027-01-01', s: 0, c: '', b: '2026-11-10', x: 0, t: iso(5000) }, junk: 5 } } });
  await a.sync.sync();
  assert.equal((await goalsOf(a))[RID(1)]?.k === 'g' && ((await goalsOf(a))[RID(1)] as { a: number }).a, 100000, 'the bad copy was ignored; this phone keeps its good one');
});

// ------------------------------------------------------------------ the due list (items of the goals block) and the old imports
import { addDueItem, dueItemsOf, removeDueItem, setDueItemDone } from '../../src/core/dueItems.ts';
import { migrateLegacy } from '../../src/data/legacy.ts';

const dueItem = (id: string, title: string, at: string) => (g: Goals): Goals => {
  const x = addDueItem(g, { kind: 'todo', title, date: '2026-12-15', amount: 0 }, at, id);
  assert.ok(x.ok);
  return x.ok ? x.items : g;
};

test('due items made on two phones both arrive, and the latest change to an item wins', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, dueItem(RID(21), 'Renew passport', iso(-5000)));
  await changeGoals(b, dueItem(RID(22), 'Call the bank', iso(-4000)));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) assert.deepEqual(dueItemsOf(await goalsOf(d)).map((i) => i.title).sort((x, y) => x.localeCompare(y)), ['Call the bank', 'Renew passport']);
  await changeGoals(a, (g) => setDueItemDone(g, RID(21), true, iso(-3000)));
  await a.sync.sync(); await b.sync.sync();
  assert.equal(dueItemsOf(await goalsOf(b)).find((i) => i.k === RID(21))!.done, true, 'the tick reached the other phone');
  await changeGoals(b, (g) => setDueItemDone(g, RID(21), false, iso(-1000))); // un-ticked later, so it wins
  await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) assert.equal(dueItemsOf(await goalsOf(d)).find((i) => i.k === RID(21))!.done, false);
  await changeGoals(b, (g) => removeDueItem(g, RID(22), iso(-500)));
  await b.sync.sync(); await a.sync.sync();
  assert.deepEqual(dueItemsOf(await goalsOf(a)).map((i) => i.title), ['Renew passport'], 'a removal reaches the other phone');
  assert.equal(a.sync.getState().pending, 0);
});

test('a due item changed while the block is being pushed stays waiting and goes out next', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, dueItem(RID(23), 'First', iso(-3000)));
  a.net.beforeBlockPost = async () => { await changeGoals(a, dueItem(RID(24), 'Second', iso(-1000))); };
  await a.sync.sync();
  assert.equal((await a.store.getMeta<GoalsBlock>('goals'))!.dirty, 1, 'the newer change was not marked as sent');
  a.net.beforeBlockPost = undefined;
  await a.sync.sync(); await b.sync.sync();
  assert.deepEqual(dueItemsOf(await goalsOf(b)).map((i) => i.title).sort((x, y) => x.localeCompare(y)), ['First', 'Second']);
});

test('malformed due items from the cloud are ignored; the old imported blocks in the cloud are no longer taken in', async () => {
  reset();
  const a = device();
  await a.signIn();
  const uid = [...mock.state.users.values()][0]!;
  const bad = { id: RID(25), k: 'd', kind: 'loan', n: 'Bad', d: '2027-01-01', a: 0, f: 0, x: 0, t: iso() };
  const good = { id: RID(26), k: 'd', kind: 'todo', n: 'Good', d: '', a: 0, f: 0, x: 0, t: iso() };
  mock.state.plans.set(`${uid}|goals`, { block: 'goals', imported_at: iso(), payload: { v: 1, items: { [RID(25)]: bad, [RID(26)]: good } } });
  const row = (block: string, payload: unknown) => mock.state.plans.set(`${uid}|${block}`, { block, imported_at: iso(), payload });
  row('due', { v: 1, items: [{ k: 'todo|2027-01-01|old', kind: 'todo', title: 'Old', due: '2027-01-01', amount: null, done: false }] });
  row('budget', { v: 1, months: ['2026-11'], rows: [{ c: 'Rent', g: 'Spending', p: [1] }] });
  row('due_done', { items: { x: { d: 1, t: iso() } } });
  row('networth', { v: 1, items: [] });
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.deepEqual(dueItemsOf(await goalsOf(a)).map((i) => i.title), ['Good']);
  for (const k of ['block:due', 'plan', 'dueDone', 'block:networth']) assert.equal(await a.store.getMeta(k), undefined, k);
});

test('an old imported due list and plan are brought into the app once, the same on every phone, and the old blocks are deleted', async () => {
  reset();
  const a = device(); const b = device();
  const imported = '2026-11-01T00:00:00.000Z';
  const old = {
    due: { v: 1, importedAt: imported, dirty: 0, items: [
      { k: 'todo|2026-12-15|renew passport', kind: 'todo', title: 'Renew passport', due: '2026-12-15', amount: null, done: false },
      { k: 'oneoff|2027-03-31|annual fee', kind: 'oneoff', title: 'Annual fee', due: '2027-03-31', amount: 12000, done: false },
      { k: 'todo||read the policy', kind: 'todo', title: 'Read the policy', due: null, amount: null, done: false },
    ] },
    marks: { items: { 'todo|2026-12-15|renew passport': { d: 1, t: '2026-11-05T00:00:00.000Z' }, 'oneoff|2027-03-31|annual fee': { d: 0, t: '2026-11-06T00:00:00.000Z', x: 1 } }, dirty: 0 },
    plan: { v: 1, importedAt: imported, dirty: 0, months: ['2026-11', '2026-12'], rows: [{ c: 'Rent', g: 'Spending', p: [9000, 9500] }, { c: 'Bike EMI', g: 'EMI', p: [12554, 12554] }] },
  };
  for (const d of [a, b]) {
    await d.store.setMeta('block:due', old.due);
    await d.store.setMeta('dueDone', old.marks);
    await d.store.setMeta('plan', old.plan);
    await d.store.setMeta('block:networth', { v: 1, asOf: null, items: [{ label: 'Net worth', value: 5, unit: '₹' }], importedAt: imported, dirty: 0 });
  }
  const r = await migrateLegacy(a.store, '2026-11-11');
  assert.deepEqual(r, { due: 2, budgets: 2 }, 'the removed annual fee is not brought across');
  const items = dueItemsOf(await goalsOf(a));
  assert.deepEqual(items.map((i) => [i.title, i.done]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))), [['Read the policy', false], ['Renew passport', true]]);
  for (const k of ['block:due', 'dueDone', 'plan', 'block:networth']) assert.equal(await a.store.getMeta(k), undefined, k);
  assert.deepEqual(await migrateLegacy(a.store, '2026-11-11'), { due: 0, budgets: 0 }, 'a second run finds nothing');
  await migrateLegacy(b.store, '2026-11-11');
  assert.deepEqual(await goalsOf(a), await goalsOf(b), 'two phones migrating on their own make identical items');
  await a.signIn(); await b.signIn();
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  assert.equal(dueItemsOf(await goalsOf(b)).length, 2, 'no copies after both phones sync');
  const mine = (await a.store.getMeta<{ items: Record<string, { b: number }> }>('mine'))!.items;
  assert.equal(Object.keys(mine).length, 2);
});

// ------------------------------------------------------------------ the profile (a row of its own, one per account)
import type { ProfileBlock } from '../../src/data/sync.ts';

const profileOf = async (d: ReturnType<typeof device>) => d.store.getMeta<ProfileBlock>('profile');
const saveProfileOn = (d: ReturnType<typeof device>, name: string, whatsapp: string, at: string) =>
  d.store.setMeta('profile', { name, whatsapp, t: at, dirty: 1 } satisfies ProfileBlock);

test('the profile goes up with the account email beside it, and arrives on the other phone', async () => {
  reset();
  const a = device('raj@example.com'); const b = device('raj@example.com');
  await a.signIn(); await b.signIn();
  await saveProfileOn(a, 'Raj', '+919876543210', iso(-2000));
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 1, 'the profile waits to go up');
  await a.sync.sync();
  assert.equal(a.sync.getState().pending, 0);
  const row = [...mock.state.profiles.values()][0]!;
  assert.deepEqual([row.name, row.whatsapp, row.email], ['Raj', '+919876543210', 'raj@example.com']);
  assert.equal((await profileOf(a))!.dirty, 0);
  await b.sync.sync();
  const got = (await profileOf(b))!;
  assert.deepEqual([got.name, got.whatsapp, got.dirty], ['Raj', '+919876543210', 0]);
  assert.equal(b.sync.getState().pending, 0);
});

test('the latest profile change wins on both phones, whichever phone pushes first', async () => {
  reset();
  const a = device('raj@example.com'); const b = device('raj@example.com');
  await a.signIn(); await b.signIn();
  await saveProfileOn(a, 'Raj', '', iso(-5000));
  await a.sync.sync(); await b.sync.sync();
  await saveProfileOn(b, 'Raj Singh', '+919876543210', iso(-1000)); // the later change, made on B
  await saveProfileOn(a, 'Rohan', '', iso(-3000)); // an earlier change made offline on A
  await a.sync.sync(); // A pushes its older change first: it is accepted only if it is newer than the cloud's (it is not)
  await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) assert.deepEqual([(await profileOf(d))!.name, (await profileOf(d))!.whatsapp], ['Raj Singh', '+919876543210']);
  assert.equal([...mock.state.profiles.values()][0]!.name, 'Raj Singh');
});

test('a number saved before only Indian numbers were allowed stays on the phone and never goes up', async () => {
  reset();
  const a = device('raj@example.com');
  await a.signIn();
  await saveProfileOn(a, 'Raj', '+442079460958', iso(-2000));
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.equal([...mock.state.profiles.values()][0]!.whatsapp, '', 'the row carries no number');
  assert.equal((await profileOf(a))!.whatsapp, '+442079460958', 'the phone still has it');
  await a.sync.sync();
  assert.equal((await profileOf(a))!.whatsapp, '+442079460958', 'a pull does not wipe it');
});

test('a profile row from the cloud with a bad number is ignored', async () => {
  reset();
  const a = device('raj@example.com');
  await a.signIn();
  const uid = [...mock.state.users.values()][0]!;
  mock.state.profiles.set(uid, { user_id: uid, name: 'Raj', email: 'raj@example.com', whatsapp: '+14155550123', updated_at: iso(-1000) });
  await a.sync.sync();
  assert.equal(await profileOf(a), undefined);
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
});

test('without the profiles table in the database everything else still syncs and the profile waits', async () => {
  reset();
  mock.state.profilesTableMissing = true;
  const a = device('raj@example.com');
  await a.signIn();
  await a.store.putEntries([entry()]);
  await saveProfileOn(a, 'Raj', '', iso(-2000));
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.equal(mock.state.entries.size, 1, 'the payment went up');
  assert.equal((await profileOf(a))!.dirty, 1, 'the profile is still waiting');
  mock.state.profilesTableMissing = false;
  await a.sync.sync();
  assert.equal((await profileOf(a))!.dirty, 0, 'it goes up once the table exists');
  assert.equal([...mock.state.profiles.values()][0]!.name, 'Raj');
});

test("another account never sees someone else's profile", async () => {
  reset();
  const a = device('a@example.com'); const x = device('x@example.com');
  await a.signIn(); await x.signIn();
  await saveProfileOn(a, 'Raj', '+919876543210', iso(-1000));
  await a.sync.sync(); await x.sync.sync();
  assert.equal(await profileOf(x), undefined);
});

// ------------------------------------------------------------------ notification dismissals and switches (items of the goals block)
import { dismissNotice, dismissedKeys, enabledKinds, setNoticeKind } from '../../src/core/notifications.ts';

test('a notification dismissed on one phone is hidden on the other, and so is a kind switched off', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, (g) => dismissNotice(g, 'due:abc:soon', iso(-3000)));
  await changeGoals(b, (g) => dismissNotice(g, 'backup:2026-11', iso(-2000)));
  await changeGoals(a, (g) => setNoticeKind(g, 'sync', false, iso(-1000)));
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync();
  for (const d of [a, b]) {
    const g = await goalsOf(d);
    assert.deepEqual([...dismissedKeys(g)].sort(), ['backup:2026-11', 'due:abc:soon']);
    assert.equal(enabledKinds(g).has('sync'), false);
    assert.equal(enabledKinds(g).has('due'), true);
  }
  assert.equal(a.sync.getState().pending, 0);
});

// ------------------------------------------------------------------ the sign-in record (two read-only database functions)
test('the account sees its own live sessions, this phone marked, and its own sign-in record', async () => {
  reset();
  const a = device('raj@example.com'); const other = device('someone@example.com');
  await a.signIn(); await other.signIn();
  const uid = [...mock.state.users.entries()].find(([email]) => email === 'raj@example.com')![1];
  mock.state.sessions.push({ id: 'phone-2', uid, created_at: '2026-11-10T08:00:00.000Z', refreshed_at: '2026-11-10T09:00:00.000Z', user_agent: 'Mozilla/5.0 (iPhone) Safari/604.1' });
  mock.state.signIns.push({ uid, at: '2026-11-10T08:00:00.000Z', action: 'user_modified' });
  const sessions = await a.sync.fetchSessions();
  assert.equal(sessions.length, 2, 'this sign-in and the seeded one, not the other account\'s');
  assert.equal(sessions.filter((s) => s.isCurrent).length, 1);
  assert.equal(sessions.find((s) => s.id === 'phone-2')!.isCurrent, false);
  assert.equal(sessions.find((s) => s.id === 'phone-2')!.userAgent, 'Mozilla/5.0 (iPhone) Safari/604.1');
  const log = await a.sync.fetchSignInLog();
  assert.deepEqual(log.map((e) => e.action).sort(), ['login', 'user_modified']);
  assert.equal((await other.sync.fetchSessions()).length, 1);
  assert.equal((await a.sync.fetchSignInLog(1)).length, 1, 'the limit is sent');
});

test('without the database functions the sign-in record answers 404, and syncing is not affected', async () => {
  reset();
  mock.state.signInFunctionsMissing = true;
  const a = device('raj@example.com');
  await a.signIn();
  await assert.rejects(a.sync.fetchSessions(), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  await assert.rejects(a.sync.fetchSignInLog(), (e: unknown) => e instanceof Error && 'status' in e && e.status === 404);
  await a.store.putEntries([entry()]);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.equal(mock.state.entries.size, 1);
});

test('a phone that does not sync cannot ask for the record', async () => {
  reset();
  const d = device('x@example.com', { supabaseUrl: '', supabaseKey: '' });
  await d.sync.init();
  await assert.rejects(d.sync.fetchSessions(), /not set up/);
});

// ------------------------------------------------------------------ old removals are cleared, and the phones still settle
import { purgeRemoved } from '../../src/core/goals.ts';

const DAY_MS = 86_400_000;
// a change made the way the app makes it: old removals are cleared as part of it
const tidyChange = (d: ReturnType<typeof device>, f: (g: Goals) => Goals) =>
  d.store.mutateMeta<GoalsBlock>('goals', (cur) => ({ items: purgeRemoved(f(cur?.items ?? {}), iso()), dirty: 1 }));
const removedAt = (id: string, at: string) => (g: Goals): Goals => ({ ...g, [id]: { ...g[id]!, x: 1, t: at } });

test('a removal cleared on a phone is not brought back by the cloud, and the cloud copy is cleaned too', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, makeGoal(RID(1), iso(-300 * DAY_MS)));
  await changeGoals(a, removedAt(RID(1), iso(-200 * DAY_MS)));
  await a.sync.sync();
  const stored = () => [...mock.state.plans.values()].find((p) => p.block === 'goals')!.payload.items as Record<string, unknown>;
  assert.ok(Object.hasOwn(stored(), RID(1)), 'the cloud holds the old removal');
  await tidyChange(a, makeGoal(RID(2), iso())); // any change clears it on this phone
  assert.equal(Object.hasOwn(await goalsOf(a), RID(1)), false);
  await a.sync.sync(); await a.sync.sync();
  assert.equal(Object.hasOwn(await goalsOf(a), RID(1)), false, 'a pull does not bring it back');
  assert.equal(Object.hasOwn(stored(), RID(1)), false, 'and the next upload cleans the cloud copy');
  assert.equal((await a.store.getMeta<GoalsBlock>('goals'))!.dirty, 0);
  await b.sync.sync();
  assert.deepEqual(Object.keys(await goalsOf(b)).sort(), [RID(2)]);
});

test('a phone that still holds an old removal does not push it back once the cloud has cleared it', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  await changeGoals(a, makeGoal(RID(1), iso(-300 * DAY_MS)));
  await changeGoals(a, removedAt(RID(1), iso(-200 * DAY_MS)));
  await a.sync.sync(); await b.sync.sync(); // both hold the old removal
  await tidyChange(a, makeGoal(RID(2), iso()));
  await a.sync.sync(); // the cloud is cleaned
  await b.sync.sync(); await b.sync.sync();
  assert.equal(Object.hasOwn(await goalsOf(b), RID(1)), false, 'b drops it when it pulls');
  assert.equal(b.sync.getState().pending, 0, 'and has nothing to upload because of it');
});

test('more removals than a kind has room for: the oldest go on every phone and the phones settle', async () => {
  reset();
  const a = device(); const b = device();
  await a.signIn(); await b.signIn();
  for (let n = 1; n <= 125; n++) { // goals have room for 4 x 30 = 120 removed ones
    await changeGoals(a, makeGoal(RID(n), iso(-(n + 1) * 1000)));
    await changeGoals(a, removedAt(RID(n), iso(-n * 1000)));
  }
  await a.sync.sync(); await b.sync.sync(); await a.sync.sync(); await b.sync.sync();
  const removed = (g: Goals) => Object.values(g).filter((x) => x.x === 1);
  assert.equal(removed(await goalsOf(a)).length, 120);
  assert.deepEqual(Object.keys(await goalsOf(a)).sort(), Object.keys(await goalsOf(b)).sort());
  assert.equal(a.sync.getState().pending, 0);
  assert.equal(b.sync.getState().pending, 0);
  assert.equal(Object.hasOwn(await goalsOf(a), RID(125)), false, 'the oldest removal is the one that went');
  assert.equal(Object.hasOwn(await goalsOf(a), RID(1)), true);
});

// ------------------------------------------------------------------ pushing many rows: chunks of 200, refusals and server failures
// n payments with ids in order (RID(1) first); the numbers in `bad` have an empty category, which the database refuses.
const manyEntries = (n: number, bad: number[]): Entry[] =>
  Array.from({ length: n }, (_, i) => ({ ...entry({ note: `n${i + 1}` }), id: RID(i + 1), category: bad.includes(i + 1) ? '' : 'Rent' }));

test('rows refused in different chunks: every chunk is still sent, and only what was refused stays waiting', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries(manyEntries(450, [5, 250, 430])); // one refused row in each of the three chunks of 200, 200 and 50
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 447, 'everything else went up, whatever an earlier chunk met');
  assert.equal(d.sync.getState().mode, 'error', 'the refusal is reported at the end');
  assert.equal(d.sync.getState().pending, 3);
  for (const n of [5, 250, 430]) assert.equal((await d.store.getEntry(RID(n)))!.dirty, 1);
  assert.equal((await d.store.getEntry(RID(6)))!.dirty, 0);
});

test('a server failure while a chunk is sent stops the sending at once; the next sync sends everything', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries(manyEntries(450, []));
  d.net.beforePost = async () => { mock.state.failNext = { status: 500, body: { message: 'boom' } }; }; // the first chunk's request fails
  await d.sync.sync();
  assert.equal(d.sync.getState().error, 'boom');
  assert.equal(mock.state.entries.size, 0, 'the later chunks were not tried after a failure that is not a refusal');
  assert.equal(d.sync.getState().pending, 450);
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 450);
  assert.equal(d.sync.getState().pending, 0);
});

test('a server failure while a refused chunk is sent row by row stops there; the next sync finishes', async () => {
  reset();
  const d = device();
  await d.signIn();
  await d.store.putEntries(manyEntries(3, [1])); // one chunk of three with a bad row first
  let posts = 0;
  const hook = async () => { posts++; if (posts === 2) mock.state.failNext = { status: 500, body: { message: 'boom' } }; else d.net.beforePost = hook; };
  d.net.beforePost = hook; // the chunk is refused (post 1); the first row on its own (post 2) fails with a server error
  await d.sync.sync();
  assert.equal(d.sync.getState().error, 'boom');
  assert.equal(mock.state.entries.size, 0, 'the rows after it were not tried');
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 2, 'the good rows go up, the refused one stays');
  assert.equal(d.sync.getState().pending, 1);
});

// ---------------------------------------------------------------- version 2.2: repeats in a group
import type { GroupRepeat } from '../../src/core/groupRepeats.ts';
import { newId } from '../../src/core/logic.ts';

test('2.2: a repeat set up on one phone shows on the other; a month counts once; a retry is the same log; an edit keeps the link', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const rid = newId();
  const first = newId();
  await a.sync.addGroupRepeat({ id: rid, groupId: gid, category: 'Rent', note: '', amount: 18000, day: 1, paidBy: A, shares: { [A]: 10000, [B]: 8000 }, entryId: first, date: lastMonth });
  const back = await a.store.getEntry(first);
  assert.equal(back?.repeat_id, rid, 'the first month came back from the server with its link');
  assert.equal(back?.repeat_month, lastMonth.slice(0, 7));
  assert.equal(back?.dirty, 0);
  await b.sync.sync();
  const seen = (await b.store.getMeta<GroupRepeat[]>('groupRepeats')) ?? [];
  assert.deepEqual(seen.map((r) => [r.id, r.done_through, r.paid_by]), [[rid, lastMonth.slice(0, 7), A]]);
  // B logs this month; the same tap again (a lost answer) is fine; A's own tap is refused as done
  const logId = newId();
  await b.sync.logGroupRepeat(rid, month, logId);
  await b.sync.logGroupRepeat(rid, month, logId);
  await assert.rejects(a.sync.logGroupRepeat(rid, month, newId()), (e: unknown) => e instanceof SyncError && e.status === 409);
  await a.sync.sync();
  const logs = (await a.store.allEntries()).filter((x) => x.repeat_id === rid && x.repeat_month === month);
  assert.deepEqual(logs.map((x) => [x.id, x.owner_id, x.paid_by]), [[logId, B, A]], 'one expense for the month, logged by B, paid by A');
  // A changes the note of the first month: the push does not send the link, and the server keeps it
  const mine = (await a.store.getEntry(first))!;
  await a.store.putEntries([{ ...editEntry(mine, { note: 'flat' }, iso(1000)), dirty: 1 }]);
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.equal(mock.state.entries.get(first).note, 'flat');
  assert.equal(mock.state.entries.get(first).repeat_id, rid, 'the link stays on the server');
  assert.equal((await a.store.getEntry(first))?.repeat_id, rid, 'and on the phone');
});

test('2.3.8: a repeat can start in a later month, up to a year ahead; the months before it cannot be logged or skipped', async () => {
  const { a, b, gid, A, B } = await twoInAGroup();
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 3, 5)).toISOString().slice(0, 10);
  const rid = newId();
  const eid = newId();
  const setUp = (date: string, id = rid, entryId = eid) => a.sync.addGroupRepeat({ id, groupId: gid, category: 'Rent', note: '', amount: 18000, day: 5, paidBy: A, shares: { [A]: 10000, [B]: 8000 }, entryId, date });
  await setUp(first);
  await setUp(first); // a retry after a lost answer
  const back = await a.store.getEntry(eid);
  assert.deepEqual([back?.entry_date, back?.repeat_id, back?.repeat_month], [first, rid, first.slice(0, 7)]);
  await b.sync.sync();
  const seen = (await b.store.getMeta<GroupRepeat[]>('groupRepeats')) ?? [];
  assert.deepEqual(seen.map((r) => [r.id, r.done_through]), [[rid, first.slice(0, 7)]]);
  await assert.rejects(b.sync.logGroupRepeat(rid, month, newId()), (e: unknown) => e instanceof SyncError && e.status === 409);
  await assert.rejects(b.sync.skipGroupRepeat(rid, month), (e: unknown) => e instanceof SyncError && e.status === 409);
  const year = new Date(Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), Math.min(now.getUTCDate(), 28))).toISOString().slice(0, 10);
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  await setUp(next, newId(), newId());
  await setUp(year, newId(), newId());
  await assert.rejects(setUp(new Date(now.getTime() + 368 * 86400000).toISOString().slice(0, 10), newId(), newId()), (e: unknown) => e instanceof SyncError && e.status === 400);
  assert.equal((await a.store.allEntries()).filter((x) => x.repeat_id).length, 3);
});

test('2.2: before the SQL is run there are no repeats, and the rest of the sync goes on', async () => {
  const { a } = await twoInAGroup();
  mock.state.repeatsTableMissing = true;
  await a.sync.sync();
  assert.equal(a.sync.getState().mode, 'idle', a.sync.getState().error ?? '');
  assert.deepEqual(await a.store.getMeta<GroupRepeat[]>('groupRepeats'), []);
});

// ---------------------------------------------------------------- cards (2.4)
const CARD = '44444444-4444-4444-8444-444444444444';
const cardsBlock = async (d: ReturnType<typeof device>, name = 'HDFC', now = iso()) => {
  const cur = (await d.store.getMeta<CardsBlock>('cards'))?.items ?? {};
  const r = addCard(cur, { name, kind: 'c', statementDay: 25, dueDay: 15, owed: 0, bill: 0, billToday: false, logged: true, account: null, cats: [], main: false }, '2026-11-01', now, name === 'HDFC' ? CARD : undefined);
  assert.ok(r.ok);
  await d.store.setMeta('cards', { items: r.cards, dirty: 1 });
};
const links = async (d: ReturnType<typeof device>) => (await d.store.getMeta<CardLinks>('cardLinks')) ?? {};
const resetCards = () => { reset(); mock.state.cardLinks.clear(); mock.state.cardsMissing = false; };

test('cards: the cards and what is kept beside payments reach the other device, and two devices merge', async () => {
  resetCards();
  const a = device();
  const b = device();
  await a.signIn();
  await b.signIn();
  await cardsBlock(a);
  const e = entry({ method: 'Card' });
  await a.store.putEntries([e]);
  await a.store.setMeta('cardLinks', setLink({}, e.id, { card: CARD }, iso()));
  await a.sync.refreshPending();
  assert.equal(a.sync.getState().pending, 3);
  await a.sync.sync();
  assert.deepEqual([a.sync.getState().mode, a.sync.getState().pending], ['idle', 0]);
  await cardsBlock(b, 'ICICI');
  await b.sync.sync();
  await a.sync.sync();
  for (const d of [a, b]) assert.deepEqual(allCards((await d.store.getMeta<CardsBlock>('cards'))!.items).map((c) => c.n).sort(), ['HDFC', 'ICICI']);
  assert.equal((await links(b))[e.id]!.card, CARD);
  assert.equal((await links(b))[e.id]!.dirty, 0);
  await b.store.setMeta('cardLinks', setLink(await links(b), e.id, { card: null, how: 'UPI' }, iso(5000)));
  await b.sync.sync();
  await a.sync.sync();
  assert.deepEqual([(await links(a))[e.id]!.card, (await links(a))[e.id]!.how], [null, 'UPI']);
});

test('cards: before the 2.4 SQL is run, payments go up as before and the cards wait on the device', async () => {
  resetCards();
  mock.state.cardsMissing = true;
  const d = device();
  await d.signIn();
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'idle'); // nothing about cards: no error
  await cardsBlock(d);
  const e = entry({ method: 'Card' });
  await d.store.putEntries([e]);
  await d.store.setMeta('cardLinks', setLink({}, e.id, { card: CARD }, iso()));
  await d.sync.sync();
  assert.equal(mock.state.entries.size, 1);
  assert.deepEqual([d.sync.getState().mode, d.sync.getState().pending], ['error', 2]);
  assert.ok(d.sync.getState().lastSync);
  mock.state.cardsMissing = false;
  await d.sync.sync();
  assert.deepEqual([d.sync.getState().mode, d.sync.getState().pending, mock.state.cardLinks.size], ['idle', 0, 1]);
});

test('cards: a refused payment does not hold up the cards, and a refused card row does not hold up the others', async () => {
  resetCards();
  const d = device();
  await d.signIn();
  await d.sync.sync();
  await cardsBlock(d);
  const good = entry({ method: 'Card' });
  await d.store.putEntries([good, { ...entry(), method: 'Cheque' as never }]);
  await d.store.setMeta('cardLinks', setLink(setLink({}, good.id, { card: CARD }, iso()), entry().id, { how: 'Cheque' as never }, iso()));
  await d.sync.sync();
  assert.equal(d.sync.getState().mode, 'error');
  assert.equal(mock.state.cardLinks.size, 1);
  assert.ok([...mock.state.plans.values()].some((p: { block: string }) => p.block === 'cards'));
});

test('cards: a backup restored into another account takes its card rows along under the new ids', async () => {
  resetCards();
  const d = device('other@example.com');
  await d.signIn();
  const OLD = '99999999-9999-4999-8999-999999999999';
  const FRIEND = '88888888-8888-4888-8888-888888888888';
  const GROUP = '77777777-7777-4777-8777-777777777777';
  const mine = { ...entry({ method: 'Card' }), owner_id: OLD };
  const theirs = { ...entry({ method: 'Card' }), owner_id: OLD, group_id: GROUP, paid_by: FRIEND, shares: { [OLD]: 50, [FRIEND]: 50 } };
  await d.store.putEntries([mine, theirs]);
  await d.store.setMeta('cardLinks', setLink({}, mine.id, { card: CARD }, iso()));
  await d.sync.sync();
  const now = await d.store.allEntries();
  const paid = now.find((e) => e.method === 'Card')!;
  assert.equal(now.filter((e) => e.method === 'Card').length, 1); // what a friend paid is not this account's card
  assert.notEqual(paid.id, mine.id);
  assert.deepEqual(Object.keys(await links(d)), [paid.id]);
  assert.equal([...mock.state.cardLinks.values()][0].id, paid.id);
});

test('cards: erasing the device leaves nothing of them', async () => {
  resetCards();
  const d = device();
  await d.signIn();
  await cardsBlock(d);
  await d.store.setMeta('cardLinks', setLink({}, entry().id, { card: CARD }, iso()));
  await d.sync.eraseAll();
  assert.deepEqual([await d.store.getMeta('cards'), await d.store.getMeta('cardLinks'), await d.store.getMeta('cardLinkCursor')], [undefined, undefined, undefined]);
});

test('backup: the cards and their rows go in and come back, and an older backup has none', () => {
  const r = addCard({}, { name: 'HDFC', kind: 'c', statementDay: 25, dueDay: 15, owed: 5, bill: 0, billToday: false, logged: true, account: null, cats: [], main: false }, '2026-11-01', iso(), CARD);
  assert.ok(r.ok);
  const e = entry({ method: 'Card' });
  const kept = setLink({}, e.id, { card: CARD }, iso());
  const back = parseBackup(JSON.stringify(makeBackup([e], iso(), { cards: r.cards, cardLinks: kept })));
  assert.ok(back.ok);
  assert.ok(sameCards(back.cards, r.cards));
  assert.equal(restoreLinks({}, back.cardLinks)[e.id]!.dirty, 1);
  const old = parseBackup(JSON.stringify(makeBackup([e], iso())));
  assert.ok(old.ok && Object.keys(old.cards).length === 0 && Object.keys(old.cardLinks).length === 0);
});
