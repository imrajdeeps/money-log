// The made-up people, payments and cards the guide's screenshots show. Nobody real, no real amounts, only on the stand-in server.
import { randomUUID } from 'node:crypto';
import { addCard, setRepeatPay } from '../../../src/core/cards.ts';
import type { Cards } from '../../../src/core/cards.ts';
import { FEATURES_ID } from '../../../src/core/goals.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const PASSWORD = 'made-up-for-pictures';
const T = '2026-11-20T10:00:00.000Z';

export async function seed(base: string): Promise<{ flat: string; trip: string; pair: string; blue: string; green: string; invite: string }> {
  const call = async (path: string, body: unknown, token?: string, method = 'POST'): Promise<any> => {
    const r = await fetch(base + path, { method, headers: { apikey: 'test-key', 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text();
    if (!r.ok) throw new Error(`${path} ${r.status} ${t}`);
    return t ? JSON.parse(t) : null;
  };
  const u: Record<string, { token: string; id: string }> = {};
  for (const n of ['asha', 'ravi', 'meera', 'kiran']) { const s = await call('/auth/v1/signup', { email: `${n}@example.com`, password: PASSWORD }); u[n] = { token: s.access_token, id: s.user.id }; }
  const [asha, ravi, meera, kiran] = [u.asha!, u.ravi!, u.meera!, u.kiran!];
  const rpc = (name: string, args: object, who = asha) => call(`/rest/v1/rpc/${name}`, args, who.token);
  const block = (who: { token: string; id: string }, name: string, items: object) => call('/rest/v1/plan_blocks?on_conflict=owner_id,block', [{ owner_id: who.id, block: name, imported_at: T, payload: { v: 1, items } }], who.token);
  const worth = (id: string, n: string, s: 'a' | 'd', c: string, a: number, o: object = {}) => [id, { id, k: 'w', n, s, c, a, d: '2026-11-20', p: null, pd: '', e: 0, r: 0, x: 0, t: T, ...o }];
  const on = (w: object) => ({ w: { on: 1, cat: [], pay: [], at: T, ck: '2026-11-20', ...w } });
  const [bank, line, fund, fd, loan, trip1, net1, net2, d1] = Array.from({ length: 9 }, () => randomUUID());
  await block(asha, 'goals', Object.fromEntries([
    worth(bank!, 'Savings account', 'a', 'liquid', 85000, on({ pay: ['UPI'], inc: 1 })), worth(line!, 'Blue credit card', 'd', 'card', 12000, on({ pay: ['Card'] })),
    worth(fund!, 'Mutual funds', 'a', 'invest', 150000, on({ mk: 1, cat: ['Savings'] })), worth(fd!, 'Fixed deposit', 'a', 'invest', 100000, on({ ir: 7 })), worth(loan!, 'Bike loan', 'd', 'loan', 40000, { e: 4000, r: 11 }),
    [FEATURES_ID, { id: FEATURES_ID, k: 'f', on: ['plan', 'worth', 'udhaar', 'insights'], x: 0, t: T }],
    [net1!, { id: net1, k: 'n', a: 268000, d: '2026-10-31', x: 0, t: T, s: 'c' }], [net2!, { id: net2, k: 'n', a: 283000, d: '2026-11-20', x: 0, t: T, s: 'c' }],
    [trip1!, { id: trip1, k: 'g', n: 'New laptop', a: 60000, d: '2027-05-31', s: 15000, c: '', b: '2026-10-01', x: 0, t: T }],
    [d1!, { id: d1, k: 'd', kind: 'oneoff', n: 'Bike insurance', d: '2026-12-16', a: 2400, f: 0, x: 0, t: T }],
  ]));
  const cat = (n: string, g: string, b: number) => [n.toLowerCase(), { n, g, b, x: 0, t: T }];
  await block(asha, 'categories', Object.fromEntries([cat('Rent', 'Spending', 9000), cat('Groceries', 'Spending', 6000), cat('Eating out', 'Spending', 3000), cat('Transport & fuel', 'Spending', 2500), cat('Shopping', 'Spending', 2000), cat('Loan EMI', 'EMI', 4000), cat('Family support', 'Family', 5000), cat('Savings', 'Saving', 5000), cat('Credit card bill', 'Spending', 0)]));
  await block(asha, 'recurring', Object.fromEntries([[randomUUID(), 'Bills', 499, 12, 'Phone plan'], [randomUUID(), 'Savings', 5000, 20, 'SIP']].map(([id, c, a, d, n]) => [id, { id, c, a, d, m: 'UPI', n, x: 0, t: T, l: '2026-11' }])));

  const invite = async (id: string) => (await call('/rest/v1/group_invites?select=*', null, asha.token, 'GET')).find((x: any) => x.group_id === id);
  const group = async (name: string, kind: string, others: { p: { token: string; id: string }; n: string }[]) => {
    const id = await rpc('create_group', { p_name: name, p_kind: kind, p_display_name: 'Asha' });
    const inv = await invite(id);
    for (const o of others) await rpc('join_group', { p_code: inv.code, p_display_name: o.n }, o.p);
    return id as string;
  };
  const flat = await group('Flat 302', 'flatmates', [{ p: ravi, n: 'Ravi' }]);
  const trip = await group('Goa trip', 'trip', [{ p: ravi, n: 'Ravi' }, { p: meera, n: 'Meera' }]);
  const pair = await group('Home', 'couple', [{ p: meera, n: 'Meera' }]);
  await rpc('set_trip_dates', { p_group: trip, p_starts: '2026-12-05', p_ends: '2026-12-08' });
  const inv = await invite(trip);

  let cards: Cards = {};
  const add = (name: string, kind: 'c' | 'd', s: number, d: number, owed: number, bill: number, account: string | null, main = false) => {
    const r = addCard(cards, { name, kind, statementDay: s, dueDay: d, owed, bill, billToday: false, logged: true, account, cats: [], main }, '2026-11-26', `2026-11-26T04:00:0${Object.keys(cards).length}.000Z`, randomUUID());
    if (!r.ok) throw new Error(r.error);
    cards = r.cards;
    return r.id;
  };
  const blue = add('Blue credit card', 'c', 25, 15, 12000, 9000, line!, true);
  const green = add('Green credit card', 'c', 5, 25, 3400, 0, null);
  add('Blue debit card', 'd', 1, 1, 0, 0, bank!);

  const at = (d: string, h = 10) => `${d}T${String(h).padStart(2, '0')}:00:00.000Z`;
  const row = (who: { id: string }, d: string, category: string, amount: number, o: any = {}) => ({ id: randomUUID(), owner_id: who.id, kind: 'out', note: '', method: 'UPI', created_at: at(d), updated_at: at(d), deleted_at: null, group_id: null, paid_by: null, shares: null, share_of: null, entry_date: d, category, amount, ...o });
  const among = (g: string, by: { id: string }, shares: [{ id: string }, number][]) => ({ group_id: g, paid_by: by.id, shares: Object.fromEntries(shares.map(([p, a]) => [p.id, a])) });
  const mine: any[] = [
    row(asha, '2026-12-01', 'Salary', 62000, { kind: 'in', method: null, note: 'December salary' }), row(asha, '2026-11-01', 'Salary', 62000, { kind: 'in', method: null }),
    row(asha, '2026-12-02', 'Groceries', 1850, { note: 'Supermarket' }), row(asha, '2026-12-06', 'Groceries', 1240, { note: 'Vegetables', method: 'Cash' }), row(asha, '2026-12-03', 'Eating out', 2640, { note: 'Cafe', method: 'Card' }),
    row(asha, '2026-12-05', 'Transport & fuel', 900, { note: 'Petrol' }), row(asha, '2026-12-09', 'Shopping', 2350, { note: 'Shoes', method: 'Card' }), row(asha, '2026-12-07', 'Loan EMI', 4000, { note: 'Bike loan' }), row(asha, '2026-12-11', 'Groceries', 620, { note: 'Milk and bread' }),
    ...['10', '11'].flatMap((m) => [row(asha, `2026-${m}-04`, 'Groceries', 5200), row(asha, `2026-${m}-12`, 'Eating out', 2100), row(asha, `2026-${m}-15`, 'Shopping', 1500), row(asha, `2026-${m}-20`, 'Savings', 5000), row(asha, `2026-${m}-07`, 'Loan EMI', 4000), row(asha, `2026-${m}-02`, 'Rent', 9000)]),
    row(asha, '2026-12-02', 'Rent', 15000, { note: 'Room rent', ...among(flat, asha, [[asha, 9000], [ravi, 6000]]) }), row(asha, '2026-12-06', 'Eating out', 3600, { note: 'Beach dinner', ...among(trip, asha, [[asha, 1200], [ravi, 1200], [meera, 1200]]) }),
    row(asha, '2026-12-12', 'Credit card bill', 5000, { note: 'Green card bill' }),
  ];
  await call('/rest/v1/entries', mine, asha.token);
  const bill = mine.at(-1);
  const dinner = row(ravi, '2026-12-08', 'Eating out', 1800, { note: 'Dinner', method: 'Card', ...among(flat, asha, [[asha, 900], [ravi, 900]]) });
  const taxi = row(meera, '2026-12-07', 'Transport & fuel', 2400, { note: 'Taxi', updated_at: at('2026-12-09'), ...among(trip, meera, [[asha, 800], [ravi, 800], [meera, 800]]) });
  const wifi = row(ravi, '2026-12-04', 'Bills', 1000, { note: 'Wi-Fi', ...among(flat, ravi, [[asha, 500], [ravi, 500]]) });
  await call('/rest/v1/entries', [dinner, wifi, row(ravi, '2026-12-07', 'Stay', 9000, { note: 'Hotel', ...among(trip, ravi, [[asha, 3000], [ravi, 3000], [meera, 3000]]) })], ravi.token);
  await call('/rest/v1/entries', [taxi, row(meera, '2026-12-10', 'Groceries', 1600, { note: 'Groceries', ...among(pair, meera, [[asha, 800], [meera, 800]]) })], meera.token);
  // a share added by hand that its expense no longer matches
  await call('/rest/v1/entries', [row(asha, '2026-12-07', 'Transport & fuel', 700, { note: 'Taxi (my share)', method: null, share_of: taxi.id })], asha.token);
  const gas = randomUUID();
  await rpc('add_group_repeat', { p_id: gas, p_group: flat, p_category: 'Bills', p_note: 'Gas', p_amount: 1200, p_day: 1, p_paid_by: asha.id, p_shares: { [asha.id]: 600, [ravi.id]: 600 }, p_entry: randomUUID(), p_date: '2026-11-30' }, ravi);
  await block(asha, 'cards', setRepeatPay(cards, randomUUID(), '2027-01', blue, T));
  const blank = { how: null, card: null, to_card: null, bill: null, ahead: false, amount: null, day: null, owner_id: asha.id, updated_at: at('2026-12-12', 11) };
  await call('/rest/v1/card_links?on_conflict=owner_id,id', [{ ...blank, id: bill.id, to_card: green }], asha.token);

  for (const [p, n] of [[asha, 'Asha'], [kiran, 'Kiran']] as const) await call('/rest/v1/profiles?on_conflict=user_id', [{ user_id: p.id, name: n, whatsapp: '', updated_at: T }], p.token);
  const code = await rpc('circle_new_invite', {}, kiran);
  await rpc('circle_join', { p_code: typeof code === 'string' ? code : code.code ?? code[0]?.code }, asha);
  const far = new Date(Date.UTC(2027, 5, 30)).toISOString().slice(0, 10);
  await rpc('create_shared_goal', { p_name: 'New year trip', p_target: 30000, p_date: far, p_display_name: 'Asha', p_invite: [] });
  await block(kiran, 'goals', Object.fromEntries([worth(randomUUID(), 'Savings account', 'a', 'liquid', 40000), worth(randomUUID(), 'My credit card', 'd', 'card', 12000), worth(randomUUID(), 'Fixed deposit', 'a', 'invest', 50000), [FEATURES_ID, { id: FEATURES_ID, k: 'f', on: ['plan', 'worth', 'udhaar', 'insights'], x: 0, t: T }]]));
  await call('/rest/v1/entries', ['2026-12-01', '2026-12-03', '2026-12-05'].map((d) => row(kiran, d, 'Groceries', 400)), kiran.token);
  return { flat, trip, pair, blue, green, invite: inv.code };
}
