// A small stand-in for the parts of Supabase that Hisaab uses (sign-in by emailed code or by password, the PostgREST tables
// and the group functions). The group rules mirror supabase/schema.sql in outline; the real rules are tested in supabase/rls_tests.sql.
// It encodes how I understand those APIs behave. It is NOT the real service: passing these tests shows the app's own
// logic is sound, not that real Supabase accepts every request. Use it for tests and for browser checks only.
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';

// The plan block names the database accepts (plan_blocks_block_known).
const KNOWN_BLOCKS = ['budget', 'due', 'networth', 'due_done', 'categories', 'recurring', 'goals', 'cards'];

export const API_KEY = 'test-key';
const METHODS = ['UPI', 'Card', 'Cash', 'Other'];
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
};

export interface MockState {
  otp: string;
  accessTtlSec: number;
  users: Map<string, string>; // email -> user id
  codes: Map<string, string>;
  passwords: Map<string, string>; // email -> password (the real service keeps only a hash)
  confirmSignups: boolean; // Supabase's "Confirm email": a new account cannot sign in until its email is confirmed
  unconfirmed: Set<string>;
  signupsOpen: boolean;
  recoveries: { email: string; redirectTo: string | null; hash: string }[]; // the reset emails "sent", with the link's address fragment
  access: Map<string, { uid: string; exp: number; sid: string }>; // sid = the session (one per sign-in on a device)
  refresh: Map<string, { uid: string; email: string; sid: string }>;
  entries: Map<string, any>;
  plans: Map<string, any>;
  profiles: Map<string, { user_id: string; name: string; email: string; whatsapp: string; updated_at: string }>; // by user id
  sharedGoals: Map<string, any>; // version 1.29
  sharedMembers: Map<string, { goal_id: string; user_id: string; display_name: string; state: string; invited_at: string }>; // "goal|user"
  sharedTopups: Map<string, { id: string; goal_id: string; user_id: string; amount: number; topup_date: string; deleted_at: string | null; created_at: string }>;
  circleLinks: Set<string>; // version 1.28: "smaller id|larger id"
  circleInvites: Map<string, { code: string; owner_id: string; expires_at: string; used_by: string | null }>; // by code
  sessions: { id: string; uid: string; created_at: string; refreshed_at: string; user_agent: string }[]; // the server's live sessions
  signIns: { uid: string; at: string; action: string }[]; // the server's sign-in record
  signInFunctionsMissing: boolean; // the database has not had the version 1.25 SQL: PostgREST answers 404
  profilesTableMissing: boolean; // the database has not had the version 1.23 SQL: PostgREST answers 404
  groups: Map<string, any>;
  members: Map<string, any>; // `${group}|${user}`
  invites: Map<string, any>; // by group
  settlements: Map<string, any>;
  repeats: Map<string, any>; // version 2.2: group_repeats, by id
  cardLinks: Map<string, any>; // version 2.4: card_links, by owner and payment
  cardsMissing: boolean; // the database has not had the version 2.4 SQL: no table (404), and the block 'cards' is refused
  repeatsTableMissing: boolean; // the database has not had the version 2.2 SQL: PostgREST answers 404
  receipts: Map<string, any>;
  objects: Map<string, { bytes: number; owner: string; type: string; data: Buffer }>; // Storage: path -> file
  history: any[];
  requests: string[];
  failNext: { status: number; body: unknown } | null;
}

export async function startMock(opts: { staticDir?: string; port?: number } = {}) {
  const state: MockState = {
    otp: '123456', accessTtlSec: 3600,
    users: new Map(), codes: new Map(), passwords: new Map(), confirmSignups: false, unconfirmed: new Set(), signupsOpen: true, recoveries: [],
    access: new Map(), refresh: new Map(),
    entries: new Map(), plans: new Map(), profiles: new Map(), sharedGoals: new Map(), sharedMembers: new Map(), sharedTopups: new Map(), circleLinks: new Set(), circleInvites: new Map(), sessions: [], signIns: [], signInFunctionsMissing: false, profilesTableMissing: false, groups: new Map(), members: new Map(), invites: new Map(), settlements: new Map(), repeats: new Map(), repeatsTableMissing: false, cardLinks: new Map(), cardsMissing: false,
    receipts: new Map(), objects: new Map(), history: [],
    requests: [], failNext: null,
  };
  let tick = 0;
  const stamp = () => new Date().toISOString().replace('Z', String(tick++ % 1000).padStart(3, '0') + '+00:00');
  const parseTs = (s: string) => Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1'));

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    const text = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(text);
  };
  const rls = (table: string) => ({ code: '42501', details: null, hint: null, message: `new row violates row-level security policy for table "${table}"` });

  function newSession(uid: string, email: string, sid?: string) {
    const fresh = sid === undefined;
    sid ??= randomUUID();
    const nowIso = new Date().toISOString();
    if (fresh) {
      state.sessions.push({ id: sid, uid, created_at: nowIso, refreshed_at: nowIso, user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/150.0 Safari/537.36' });
      state.signIns.push({ uid, at: nowIso, action: 'login' });
    } else {
      const row = state.sessions.find((x) => x.id === sid);
      if (row) row.refreshed_at = nowIso;
    }
    const access_token = `at-${randomUUID()}`;
    const refresh_token = `rt-${randomUUID()}`;
    const expires_at = Math.floor(Date.now() / 1000) + state.accessTtlSec;
    state.access.set(access_token, { uid, exp: expires_at, sid });
    state.refresh.set(refresh_token, { uid, email, sid });
    return { access_token, token_type: 'bearer', expires_in: state.accessTtlSec, expires_at, refresh_token, user: { id: uid, email } };
  }

  function uidOf(req: IncomingMessage): string | null {
    const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''));
    const t = m ? state.access.get(m[1]!) : undefined;
    return t && t.exp > Date.now() / 1000 ? t.uid : null;
  }

  async function body(req: IncomingMessage): Promise<any> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : undefined;
  }

  // ---------- the group rules (outline of supabase/schema.sql)
  const err = (status: number, code: string, message: string) => ({ status, body: { code, details: null, hint: null, message } });
  const refuse = (message: string) => err(400, '23514', message);
  const denied = (table: string) => err(403, '42501', `new row violates row-level security policy for table "${table}"`);
  const member = (gid: string, uid: string) => state.members.get(`${gid}|${uid}`);
  const active = (gid: string, uid: string) => { const m = member(gid, uid); return Boolean(m && !m.left_at); };
  const activeIn = (gid: string) => [...state.members.values()].filter((m) => m.group_id === gid && !m.left_at);
  const money = (n: number) => Math.round(n * 100);
  const balance = (gid: string, uid: string): number => {
    let b = 0;
    for (const e of state.entries.values()) {
      if (e.group_id !== gid || e.deleted_at) continue;
      if (e.paid_by === uid) b += money(e.amount);
      if (e.shares && uid in e.shares) b -= money(e.shares[uid]);
    }
    for (const x of state.settlements.values()) {
      if (x.group_id !== gid || x.deleted_at) continue;
      if (x.from_user === uid) b += money(x.amount);
      if (x.to_user === uid) b -= money(x.amount);
    }
    return b;
  };
  const code12 = () => randomUUID().replace(/-/g, '').slice(0, 12);
  const names = (e: any): string[] => (e && e.group_id ? [e.paid_by, ...Object.keys(e.shares ?? {})] : []);
  const entryProblem = (r: any, old: any, uid: string): { status: number; body: unknown } | null => {
    if (!r.group_id) return r.paid_by || r.shares ? refuse('A private payment cannot carry paid_by or shares') : null;
    if (!active(r.group_id, uid)) return denied('entries');
    if (!r.paid_by || !r.shares || typeof r.shares !== 'object' || Array.isArray(r.shares)) return refuse('A shared expense needs paid_by and shares');
    if ((!old || old.group_id !== r.group_id) && state.groups.get(r.group_id)?.closed_at) return refuse('This trip is closed');
    if (r.owner_id !== r.paid_by && !(r.owner_id in r.shares)) return refuse('You can only record an expense that you paid or share in');
    const total = Object.values<number>(r.shares).reduce((a, v) => a + money(v), 0);
    if (total !== money(r.amount)) return refuse(`The shares add up to ${total / 100} but the expense is ${r.amount}`);
    const changedPeople = !old || old.group_id !== r.group_id || old.paid_by !== r.paid_by || JSON.stringify(old.shares) !== JSON.stringify(r.shares);
    if (changedPeople) for (const u of names(r)) if (!active(r.group_id, u)) return refuse('The payer or a share names someone who is not a current member of this group');
    if (old && old.group_id && (changedPeople || old.amount !== r.amount || old.deleted_at !== r.deleted_at) && names(old).some((u) => !active(old.group_id, u))) {
      return refuse('This expense names someone who has left the group, so its amount, people and deletion are frozen');
    }
    return null;
  };
  const settlementProblem = (r: any, old: any, uid: string): { status: number; body: unknown } | null => {
    if (r.created_by !== uid || (old && old.created_by !== uid)) return denied('settlements');
    if (!active(r.group_id, uid) || (r.from_user !== uid && r.to_user !== uid)) return denied('settlements');
    if (r.from_user === r.to_user || !(r.amount > 0)) return refuse('A settlement is between two different people for more than zero');
    const changed = !old || old.from_user !== r.from_user || old.to_user !== r.to_user || old.amount !== r.amount;
    if (changed && (!active(r.group_id, r.from_user) || !active(r.group_id, r.to_user))) return refuse('Both people in a settlement must be current members of the group');
    if (old && (changed || old.deleted_at !== r.deleted_at) && [old.from_user, old.to_user].some((u) => !active(old.group_id, u))) return refuse('This settlement involves someone who has left the group, so it is frozen');
    return null;
  };

  // ---------- repeats in a group (2.2), in outline: the people in it act on it, a month counts once, the expense is added here
  const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
  const monthNow = (shiftDays: number) => new Date(Date.now() + shiftDays * 86400000).toISOString().slice(0, 7);
  const thisMonthSomewhere = (m: unknown) => typeof m === 'string' && MONTH.test(m) && m >= monthNow(-0.5) && m <= monthNow(14 / 24);
  const afterMonth = (m: string) => { const [y, mo] = m.split('-').map(Number) as [number, number]; return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  const dayIn = (m: string, d: number) => { const [y, mo] = m.split('-').map(Number) as [number, number]; return `${m}-${String(Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate())).padStart(2, '0')}`; };
  const splitProblem = (gid: string, amount: number, paidBy: string, shares: any): { status: number; body: unknown } | null => {
    if (!(amount > 0 && amount < 1e9) || Math.round(amount * 100) !== amount * 100) return err(400, '22023', 'Enter an amount above zero, in rupees and paise');
    if (!shares || typeof shares !== 'object' || Array.isArray(shares) || Object.keys(shares).length === 0) return err(400, '22023', 'A repeat needs a split');
    if (!active(gid, paidBy) || Object.keys(shares).some((u) => !active(gid, u))) return err(400, '22023', 'A share names someone who is not a current member of this group');
    const total = Object.values<number>(shares).reduce((t, v) => t + money(v), 0);
    return total === money(amount) ? null : err(400, '22023', `The shares add up to ${total / 100} but the amount is ${amount}`);
  };
  const addLoggedEntry = (id: string, uid: string, r: any, date: string, month: string) => {
    const now = new Date().toISOString();
    state.entries.set(id, { id, owner_id: uid, entry_date: date, kind: 'out', category: r.category, amount: r.amount, note: r.note, method: null, created_at: now, updated_at: now,
      deleted_at: null, exported_at: null, group_id: r.group_id, paid_by: r.paid_by, shares: r.shares, share_of: null, repeat_id: r.id, repeat_month: month, synced_at: stamp() });
  };
  function lockRepeat(id: string, uid: string, adminOk = false): { r: any } | { status: number; body: unknown } {
    const r = state.repeats.get(id);
    if (!r || !active(r.group_id, uid)) return err(400, '22023', 'That repeat is gone');
    if (r.stopped_at) return err(400, '22023', 'That repeat was stopped');
    const admin = adminOk && member(r.group_id, uid)?.role === 'admin';
    if (r.paid_by !== uid && !(uid in r.shares) && !admin) return err(403, '42501', 'Only the people in this repeat can change it');
    return { r };
  }
  function addRepeat(a: any, uid: string): { status: number; body: unknown } {
    const ok = { status: 200, body: null };
    if (!active(a.p_group, uid)) return denied('group_repeats');
    if (state.repeats.has(a.p_id)) return state.repeats.get(a.p_id).created_by === uid && state.entries.get(a.p_entry)?.repeat_id === a.p_id ? ok : err(409, '23505', 'That repeat already exists');
    if ([...state.repeats.values()].filter((r) => r.group_id === a.p_group && !r.stopped_at).length >= 20) return err(400, '53400', 'A group can have 20 repeats at a time');
    if (state.groups.get(a.p_group)?.closed_at) return refuse('This trip is closed');
    const cat = String(a.p_category ?? '').trim();
    if (!cat || cat.length > 80 || String(a.p_note ?? '').length > 200 || !(Number.isInteger(a.p_day) && a.p_day >= 1 && a.p_day <= 31)) return err(400, '22023', 'Check the category, note and day');
    const month = String(a.p_date ?? '').slice(0, 7);
    const here = new Date(Date.now() + 14 * 3600000);
    here.setUTCFullYear(here.getUTCFullYear() + 1);
    if (!MONTH.test(month) || String(a.p_date) > here.toISOString().slice(0, 10)) return err(400, '22023', 'The first expense of a repeat can be at most a year from today');
    if (a.p_paid_by !== uid && !(a.p_shares && uid in a.p_shares)) return err(403, '42501', 'You can only set up a repeat that you pay or share in');
    const bad = splitProblem(a.p_group, a.p_amount, a.p_paid_by, a.p_shares);
    if (bad) return bad;
    const now = new Date().toISOString();
    const r = { id: a.p_id, group_id: a.p_group, category: cat, note: String(a.p_note ?? '').trim(), amount: a.p_amount, day: a.p_day, paid_by: a.p_paid_by, shares: a.p_shares,
      done_through: month, created_by: uid, created_at: now, change: 'add', change_month: null, changed_by: uid, changed_at: now, stopped_at: null, synced_at: stamp() };
    state.repeats.set(r.id, r);
    addLoggedEntry(a.p_entry, uid, r, a.p_date, month);
    return ok;
  }
  function groupRepeatCall(name: string, a: any, uid: string): { status: number; body: unknown } | null {
    const ok = { status: 200, body: null };
    if (!name.endsWith('_group_repeat')) return null;
    if (state.repeatsTableMissing) return err(404, 'PGRST202', 'Could not find the function in the schema cache');
    if (name === 'add_group_repeat') return addRepeat(a, uid);
    if (name === 'log_group_repeat') {
      const e = state.entries.get(a.p_entry);
      if (e && e.owner_id === uid && e.repeat_id === a.p_repeat && e.repeat_month === a.p_month) return ok;
      const got = lockRepeat(a.p_repeat, uid);
      if (!('r' in got)) return got;
      const r = got.r;
      if (!thisMonthSomewhere(a.p_month)) return err(400, '22023', 'Only this month can be logged');
      if (r.done_through && r.done_through >= a.p_month) return err(409, '23505', 'That month is already done');
      if (dayIn(a.p_month, r.day) > new Date(Date.now() + 14 * 3600000).toISOString().slice(0, 10)) return err(400, '22023', 'It can be logged from its day on');
      if (state.groups.get(r.group_id)?.closed_at) return refuse('This trip is closed');
      if (!active(r.group_id, r.paid_by) || Object.keys(r.shares).some((u) => !active(r.group_id, u))) return refuse('A share names someone who is not a current member of this group');
      addLoggedEntry(a.p_entry, uid, r, dayIn(a.p_month, r.day), a.p_month);
      Object.assign(r, { done_through: a.p_month, synced_at: stamp() });
      return ok;
    }
    const got = lockRepeat(a.p_repeat, uid, name === 'stop_group_repeat');
    if (!('r' in got)) return got;
    const r = got.r;
    const now = new Date().toISOString();
    if (name === 'skip_group_repeat') {
      if (r.done_through && a.p_month && r.done_through >= a.p_month) return err(409, '23505', 'That month is already done');
      const next = r.done_through ? afterMonth(r.done_through) : null;
      if (!(thisMonthSomewhere(a.p_month) || (next !== null && a.p_month === next && next <= afterMonth(monthNow(14 / 24))))) return err(400, '22023', 'Only this month, or next month once this one is done, can be skipped');
      Object.assign(r, { done_through: a.p_month, change: 'skip', change_month: a.p_month, changed_by: uid, changed_at: now, synced_at: stamp() });
      return ok;
    }
    if (name === 'edit_group_repeat') {
      if (!(Number.isInteger(a.p_day) && a.p_day >= 1 && a.p_day <= 31)) return err(400, '22023', 'The day must be between 1 and 31');
      if (r.paid_by !== uid && !(a.p_shares && uid in a.p_shares)) return err(403, '42501', 'You can only change a repeat so that you still pay or share in it');
      const bad = splitProblem(r.group_id, a.p_amount, r.paid_by, a.p_shares);
      if (bad) return bad;
      Object.assign(r, { amount: a.p_amount, day: a.p_day, shares: a.p_shares, change: 'edit', change_month: null, changed_by: uid, changed_at: now, synced_at: stamp() });
      return ok;
    }
    if (name === 'stop_group_repeat') {
      Object.assign(r, { stopped_at: now, change: 'stop', change_month: null, changed_by: uid, changed_at: now, synced_at: stamp() });
      return ok;
    }
    return null;
  }

  function rpc(name: string, a: any, uid: string): { status: number; body: unknown } {
    const ok = (body: unknown = null) => ({ status: 200, body });
    const adminOf = (gid: string) => Boolean(member(gid, uid) && !member(gid, uid).left_at && member(gid, uid).role === 'admin');
    const lockedOut = err(403, '42501', 'Only a group admin can do this');
    if (name === 'create_group') {
      const nm = String(a.p_name ?? '').trim(); const dn = String(a.p_display_name ?? '').trim();
      if (nm.length < 1 || nm.length > 60 || !['family', 'trip', 'flatmates', 'couple'].includes(a.p_kind) || dn.length < 1 || dn.length > 40) return err(400, '22023', 'Check the group name, kind and your name');
      if ([...state.groups.values()].filter((g) => g.created_by === uid).length >= 10) return err(400, '53400', 'You can create at most 10 groups');
      const id = randomUUID();
      state.groups.set(id, { id, name: nm, kind: a.p_kind, created_by: uid, primary_admin: uid, created_at: new Date().toISOString(), starts_on: null, ends_on: null, closed_at: null, usual_split: null, simplify: true, simplify_by: null, simplify_at: null });
      state.members.set(`${id}|${uid}`, { group_id: id, user_id: uid, display_name: dn, role: 'admin', joined_at: new Date().toISOString(), left_at: null });
      state.invites.set(id, { group_id: id, code: code12(), expires_at: new Date(Date.now() + 7 * 86400000).toISOString() });
      return ok(id);
    }
    if (name === 'join_group') {
      const norm = String(a.p_code ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
      const dn = String(a.p_display_name ?? '').trim();
      if (dn.length < 1 || dn.length > 40) return err(400, '22023', 'Enter the name others will see you as (1 to 40 characters)');
      const inv = [...state.invites.values()].find((i) => i.code === norm && Date.parse(i.expires_at) > Date.now());
      if (!inv) return err(400, '22023', 'That code is not valid or has expired');
      if (active(inv.group_id, uid)) return ok(inv.group_id);
      if (state.groups.get(inv.group_id)?.closed_at) return err(400, '53400', 'This trip is closed');
      if (activeIn(inv.group_id).length >= 20) return err(400, '53400', 'This group is full (20 people)');
      if (state.groups.get(inv.group_id)?.kind === 'couple' && activeIn(inv.group_id).length >= 2) return err(400, '53400', 'A couple is only two people');
      state.members.set(`${inv.group_id}|${uid}`, { group_id: inv.group_id, user_id: uid, display_name: dn, role: 'member', joined_at: new Date().toISOString(), left_at: null });
      if (!activeIn(inv.group_id).some((m) => m.user_id !== uid)) { member(inv.group_id, uid).role = 'admin'; state.groups.get(inv.group_id).primary_admin = uid; }
      return ok(inv.group_id);
    }
    if (name === 'reset_invite') {
      if (!adminOf(a.p_group)) return lockedOut;
      const inv = { group_id: a.p_group, code: code12(), expires_at: new Date(Date.now() + 7 * 86400000).toISOString() };
      state.invites.set(a.p_group, inv);
      return ok(inv.code);
    }
    if (name === 'leave_group') {
      const me = member(a.p_group, uid);
      if (!me || me.left_at) return err(403, '42501', 'You are not in this group');
      if (balance(a.p_group, uid) !== 0) return refuse('Settle up first: your balance in this group is not zero');
      const others = activeIn(a.p_group).filter((m) => m.user_id !== uid);
      if (me.role === 'admin' && others.length && !others.some((m) => m.role === 'admin')) return refuse('Make someone else an admin before you leave');
      if (state.groups.get(a.p_group)?.primary_admin === uid) {
        if (others.length) return err(400, '23514', 'Hand over the primary admin role before you leave');
        state.groups.get(a.p_group).primary_admin = null;
      }
      me.left_at = new Date().toISOString();
      return ok();
    }
    if (name === 'remove_member') {
      if (!adminOf(a.p_group)) return lockedOut;
      if (a.p_user === uid) return err(400, '22023', 'Use Leave group to remove yourself');
      if (state.groups.get(a.p_group)?.primary_admin === a.p_user) return err(403, '42501', 'The primary admin cannot be removed');
      if (member(a.p_group, a.p_user)?.role === 'admin' && state.groups.get(a.p_group)?.primary_admin !== uid) return err(403, '42501', 'Only the primary admin can remove an admin');
      const m = member(a.p_group, a.p_user);
      if (!m || m.left_at) return err(400, '22023', 'That person is not in this group');
      if (balance(a.p_group, a.p_user) !== 0) return refuse('They must settle up first: their balance in this group is not zero');
      m.left_at = new Date().toISOString();
      state.invites.set(a.p_group, { group_id: a.p_group, code: code12(), expires_at: new Date(Date.now() + 7 * 86400000).toISOString() });
      return ok();
    }
    const primaryOf = (gid: string) => state.groups.get(gid)?.primary_admin === uid && adminOf(gid);
    const notPrimary = err(403, '42501', 'Only the primary admin can do this');
    if (name === 'make_admin') {
      if (!primaryOf(a.p_group)) return notPrimary;
      const m = member(a.p_group, a.p_user);
      if (!m || m.left_at) return err(400, '22023', 'That person is not in this group');
      m.role = 'admin';
      return ok();
    }
    if (name === 'revoke_admin') {
      if (!primaryOf(a.p_group)) return notPrimary;
      if (state.groups.get(a.p_group).primary_admin === a.p_user) return err(400, '23514', 'The primary admin stays an admin: hand the role over first');
      const m = member(a.p_group, a.p_user);
      if (!m || m.left_at || m.role !== 'admin') return err(400, '22023', 'That person is not an admin of this group');
      m.role = 'member';
      return ok();
    }
    if (name === 'make_primary_admin') {
      if (!primaryOf(a.p_group)) return notPrimary;
      if (a.p_user === uid) return err(400, '22023', 'You are the primary admin already');
      const m = member(a.p_group, a.p_user);
      if (!m || m.left_at) return err(400, '22023', 'That person is not in this group');
      m.role = 'admin';
      state.groups.get(a.p_group).primary_admin = a.p_user;
      return ok();
    }
    if (name === 'claim_primary_admin') {
      const g = state.groups.get(a.p_group);
      const p = g?.primary_admin ? member(a.p_group, g.primary_admin) : undefined;
      if (g && p && !p.left_at && p.role === 'admin') return err(400, '23514', 'This group has a primary admin');
      const oldest = activeIn(a.p_group).filter((m) => m.role === 'admin').sort((x, y) => x.joined_at.localeCompare(y.joined_at) || x.user_id.localeCompare(y.user_id))[0];
      if (!g || oldest?.user_id !== uid) return err(403, '42501', 'Only the longest-standing admin can take over');
      g.primary_admin = uid;
      return ok();
    }
    // the Circle (version 1.28)
    const pair = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);
    const linkedWith = (u: string) => [...state.circleLinks].map((k) => k.split('|')).filter((k) => k.includes(u)).map((k) => (k[0] === u ? k[1]! : k[0]!));
    if (name === 'circle_new_invite') {
      if (linkedWith(uid).length >= 100) return err(400, '53400', 'Your Circle is full (100 people)');
      if ([...state.circleInvites.values()].filter((i) => i.owner_id === uid && !i.used_by && Date.parse(i.expires_at) > Date.now()).length >= 10) return err(400, '53400', 'You have 10 unused codes already: use or wait for one to expire');
      const code = randomUUID().replace(/-/g, '').slice(0, 20);
      state.circleInvites.set(code, { code, owner_id: uid, expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), used_by: null });
      return ok(code);
    }
    if (name === 'circle_join') {
      const norm = String(a.p_code ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
      const inv = state.circleInvites.get(norm);
      if (!inv || inv.used_by || Date.parse(inv.expires_at) <= Date.now()) return err(400, '22023', 'That code is not valid or has expired');
      if (inv.owner_id === uid) return err(400, '22023', 'That is your own code');
      state.circleLinks.add(pair(uid, inv.owner_id));
      inv.used_by = uid;
      return ok(state.profiles.get(inv.owner_id)?.name ?? '');
    }
    // shared goals (version 1.29)
    const sm = (g: string, u: string) => state.sharedMembers.get(`${g}|${u}`);
    const goalOwner = (g: string) => state.sharedGoals.get(g)?.created_by as string | undefined;
    const todayIso = new Date().toISOString().slice(0, 10);
    const inCircle = (x: string, y: string) => state.circleLinks.has(x < y ? `${x}|${y}` : `${y}|${x}`) || [...state.members.values()].some((m) => m.user_id === x && !m.left_at && active(m.group_id, y));
    const askToJoin = (g: string, owner: string, u: string): { status: number; body: unknown } | null => {
      if (!inCircle(owner, u) || owner === u) return err(403, '42501', 'You can only invite people in your Circle');
      const cur = sm(g, u);
      if (cur && cur.state !== 'left') return null;
      if ([...state.sharedMembers.values()].filter((m) => m.goal_id === g && m.state !== 'left').length >= 10) return err(400, '53400', 'A shared goal holds at most 10 people');
      state.sharedMembers.set(`${g}|${u}`, { goal_id: g, user_id: u, display_name: cur?.display_name ?? '', state: 'invited', invited_at: new Date().toISOString() });
      return null;
    };
    if (name === 'create_shared_goal') {
      const nm = String(a.p_name ?? '').trim(); const dn = String(a.p_display_name ?? '').trim();
      if (nm.length < 1 || nm.length > 60) return err(400, '22023', 'Give the goal a name of 1 to 60 characters');
      if (!(a.p_target > 0)) return err(400, '22023', 'The target must be above zero, with at most 2 decimals');
      if (!a.p_date || a.p_date <= todayIso) return err(400, '22023', 'Pick a target date after today');
      if (dn.length < 1 || dn.length > 40) return err(400, '22023', 'Enter the name others will see you as (1 to 40 characters)');
      const id = randomUUID();
      state.sharedGoals.set(id, { id, name: nm, target: a.p_target, target_date: a.p_date, created_by: uid });
      state.sharedMembers.set(`${id}|${uid}`, { goal_id: id, user_id: uid, display_name: dn, state: 'active', invited_at: new Date().toISOString() });
      for (const u of a.p_invite ?? []) { const bad = askToJoin(id, uid, u); if (bad) { state.sharedGoals.delete(id); return bad; } }
      return ok(id);
    }
    if (name === 'invite_to_shared_goal') { if (goalOwner(a.p_goal) !== uid) return err(403, '42501', 'Only the person who made the goal can do this'); return askToJoin(a.p_goal, uid, a.p_user) ?? ok(); }
    if (name === 'answer_shared_goal') {
      const m = sm(a.p_goal, uid);
      if (!m || m.state !== 'invited') return err(400, '22023', 'There is no invitation to answer');
      if (!a.p_accept) { state.sharedMembers.delete(`${a.p_goal}|${uid}`); return ok(); }
      const dn = String(a.p_display_name ?? '').trim();
      if (dn.length < 1 || dn.length > 40) return err(400, '22023', 'Enter the name others will see you as (1 to 40 characters)');
      m.state = 'active'; m.display_name = dn;
      return ok();
    }
    if (name === 'leave_shared_goal') {
      if (goalOwner(a.p_goal) === uid) return err(400, '23514', 'The person who made the goal deletes it instead of leaving');
      const m = sm(a.p_goal, uid);
      if (!m || m.state !== 'active') return err(403, '42501', 'You are not in this goal');
      m.state = 'left';
      return ok();
    }
    if (name === 'remove_from_shared_goal') {
      if (goalOwner(a.p_goal) !== uid) return err(403, '42501', 'Only the person who made the goal can do this');
      const m = sm(a.p_goal, a.p_user);
      if (m?.state === 'invited') state.sharedMembers.delete(`${a.p_goal}|${a.p_user}`); else if (m?.state === 'active') m.state = 'left';
      return ok();
    }
    if (name === 'edit_shared_goal') {
      if (goalOwner(a.p_goal) !== uid) return err(403, '42501', 'Only the person who made the goal can do this');
      Object.assign(state.sharedGoals.get(a.p_goal), { name: String(a.p_name).trim(), target: a.p_target, target_date: a.p_date });
      return ok();
    }
    if (name === 'delete_shared_goal') {
      if (goalOwner(a.p_goal) !== uid) return err(403, '42501', 'Only the person who made the goal can do this');
      state.sharedGoals.delete(a.p_goal);
      for (const k of [...state.sharedMembers.keys()]) if (k.startsWith(`${a.p_goal}|`)) state.sharedMembers.delete(k);
      for (const [k, t] of [...state.sharedTopups]) if (t.goal_id === a.p_goal) state.sharedTopups.delete(k);
      return ok();
    }
    if (name === 'add_shared_topup') {
      if (sm(a.p_goal, uid)?.state !== 'active') return err(403, '42501', 'You are not in this goal');
      if (!(a.p_amount > 0)) return err(400, '22023', 'The amount must be above zero, with at most 2 decimals');
      if (!a.p_date || a.p_date > todayIso) return err(400, '22023', 'Pick a day that is today or earlier');
      if (!state.sharedTopups.has(a.p_id)) state.sharedTopups.set(a.p_id, { id: a.p_id, goal_id: a.p_goal, user_id: uid, amount: a.p_amount, topup_date: a.p_date, deleted_at: null, created_at: new Date().toISOString() });
      return ok();
    }
    if (name === 'remove_shared_topup') {
      const t = state.sharedTopups.get(a.p_id);
      if (!t || t.goal_id !== a.p_goal || t.user_id !== uid || t.deleted_at || sm(a.p_goal, uid)?.state !== 'active') return err(403, '42501', 'That top-up is not yours or is gone');
      t.deleted_at = new Date().toISOString();
      return ok();
    }
    if (name === 'my_shared_goals') {
      const goals = [...state.sharedGoals.values()].filter((g) => ['invited', 'active'].includes(sm(g.id, uid)?.state ?? '')).sort((x, y) => x.target_date.localeCompare(y.target_date)).map((g) => {
        const me = sm(g.id, uid)!.state;
        const act = me === 'active';
        return {
          id: g.id, name: g.name, target: g.target, date: g.target_date, created_by: g.created_by, me,
          creator_name: sm(g.id, g.created_by)?.display_name ?? '',
          members: act ? [...state.sharedMembers.values()].filter((m) => m.goal_id === g.id).map((m) => ({ user_id: m.user_id, name: m.display_name, state: m.state })) : [],
          topups: act ? [...state.sharedTopups.values()].filter((t) => t.goal_id === g.id && !t.deleted_at).sort((x, y) => y.topup_date.localeCompare(x.topup_date)).map((t) => ({ id: t.id, user_id: t.user_id, amount: t.amount, date: t.topup_date })) : [],
        };
      });
      return ok({ goals });
    }
    if (name === 'circle_remove') { state.circleLinks.delete(pair(uid, a.p_user)); return ok(); }
    if (name === 'my_circle') {
      const linked = new Set(linkedWith(uid));
      const through = new Map<string, { groups: Set<string>; dn: string }>();
      for (const m of state.members.values()) {
        if (m.left_at || m.user_id === uid || !active(m.group_id, uid)) continue;
        const cur = through.get(m.user_id) ?? { groups: new Set<string>(), dn: m.display_name };
        cur.groups.add(state.groups.get(m.group_id).name);
        through.set(m.user_id, cur);
      }
      const everyone = new Set([...linked, ...through.keys()]);
      return ok([...everyone].map((u) => ({ user_id: u, name: state.profiles.get(u)?.name?.trim() || through.get(u)?.dn || '', linked: linked.has(u), shared_groups: [...(through.get(u)?.groups ?? [])].sort() })));
    }
    if (name === 'set_trip_dates') {
      if (!adminOf(a.p_group)) return lockedOut;
      const g = state.groups.get(a.p_group);
      if (a.p_starts && a.p_ends && a.p_ends < a.p_starts) return err(400, '22023', 'The trip cannot end before it starts');
      if (!g || g.kind !== 'trip') return err(400, '22023', 'Only a trip has dates');
      g.starts_on = a.p_starts ?? null; g.ends_on = a.p_ends ?? null;
      return ok();
    }
    if (name === 'set_group_closed') {
      if (!adminOf(a.p_group)) return lockedOut;
      const g = state.groups.get(a.p_group);
      if (typeof a.p_closed !== 'boolean') return err(400, '22023', 'Say whether the trip is closed');
      if (!g || g.kind !== 'trip') return err(400, '22023', 'Only a trip can be closed');
      g.closed_at = a.p_closed ? (g.closed_at ?? new Date().toISOString()) : null;
      return ok();
    }
    if (name === 'set_group_simplify') {
      if (!adminOf(a.p_group)) return lockedOut;
      const g = state.groups.get(a.p_group);
      if (!g || typeof a.p_on !== 'boolean') return err(400, '22023', 'Simplify repayments is on or off');
      if (g.simplify !== a.p_on) Object.assign(g, { simplify: a.p_on, simplify_by: uid, simplify_at: new Date().toISOString() });
      return ok();
    }
    const repeatCall = groupRepeatCall(name, a, uid);
    if (repeatCall) return repeatCall;
    if (name === 'set_usual_split') {
      if (!adminOf(a.p_group)) return lockedOut;
      const g = state.groups.get(a.p_group);
      if (!g || g.kind !== 'flatmates') return err(400, '22023', 'Only flatmates have a usual split');
      const s = a.p_split;
      if (s === null || s === undefined) { g.usual_split = null; return ok(); }
      if (s.mode === 'equal' && Object.keys(s).length === 1) { g.usual_split = { mode: 'equal' }; return ok(); }
      if (s.mode !== 'percent' || Object.keys(s).length !== 2 || !s.percent || typeof s.percent !== 'object') return err(400, '22023', 'The usual split is equal or percent');
      let total = 0;
      for (const [u, p] of Object.entries<number>(s.percent)) {
        if (typeof p !== 'number' || p < 0 || p > 100) return err(400, '22023', 'A percent is between 0 and 100, with at most 2 decimals');
        if (!active(a.p_group, u)) return err(400, '22023', 'The split names someone who is not in this group');
        total += p;
      }
      if (Math.abs(total - 100) > 0.001) return err(400, '22023', `The percentages add up to ${total}, not 100`);
      g.usual_split = s;
      return ok();
    }
    if (name === 'set_display_name') {
      const m = member(a.p_group, uid);
      const dn = String(a.p_name ?? '').trim();
      if (!m || m.left_at) return err(403, '42501', 'You are not in this group');
      if (dn.length < 1 || dn.length > 40) return err(400, '22023', 'Enter a name of 1 to 40 characters');
      m.display_name = dn;
      return ok();
    }
    return err(404, '42883', `function ${name} does not exist`);
  }

  // keyset paging like PostgREST's order=synced_at.asc,id.asc&synced_at=gte.<since>
  const page = (rows: any[], url: URL) => {
    const since = /^gte\.(.+)$/.exec(url.searchParams.get('synced_at') ?? '')?.[1];
    rows = rows.filter((r) => !since || parseTs(r.synced_at) >= parseTs(since));
    rows.sort((a, b) => (a.synced_at < b.synced_at ? -1 : a.synced_at > b.synced_at ? 1 : a.id < b.id ? -1 : 1));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 1000);
    return rows.slice(offset, offset + limit);
  };

  // ---------- receipt photos (outline of the receipts rules in supabase/schema.sql)
  const entryVisible = (eid: string, uid: string): boolean => {
    const e = state.entries.get(eid);
    return Boolean(e && (e.owner_id === uid || (e.group_id && active(e.group_id, uid))));
  };
  const receiptProblem = (r: any, old: any, uid: string): { status: number; body: unknown } | null => {
    if (r.owner_id !== uid || (old && old.owner_id !== uid)) return denied('receipts');
    if (r.path !== `${r.owner_id}/${r.id}.jpg`) return refuse('The photo path must be <owner>/<id>.jpg');
    if (!Number.isInteger(r.bytes) || r.bytes < 1 || r.bytes > 1048576) return refuse('A photo is 1 byte to 1 MB');
    if (old) {
      if (old.entry_id !== r.entry_id || old.path !== r.path || old.bytes !== r.bytes) return refuse('A receipt can only be marked uploaded, deleted or purged');
      if (r.purged_at && !old.purged_at && state.objects.has(r.path)) return refuse('The file is still in storage: remove it before marking the photo purged');
      return null;
    }
    const e = state.entries.get(r.entry_id);
    if (!e || e.owner_id !== uid || e.deleted_at || (e.group_id && !active(e.group_id, uid))) return denied('receipts');
    if ([...state.receipts.values()].filter((x) => x.entry_id === r.entry_id && !x.deleted_at && x.id !== r.id).length >= 3) return err(400, '53400', 'A payment can carry at most 3 receipt photos');
    return null;
  };
  const storageError = (status: number, message: string) => err(status, String(status), message);
  const rawBody = async (req: IncomingMessage): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };
  const canReadObject = (path: string, uid: string): boolean => {
    if (path.split('/')[0] === uid) return true;
    const r = [...state.receipts.values()].find((x) => x.path === path);
    return Boolean(r && !r.deleted_at && (r.owner_id === uid || entryVisible(r.entry_id, uid)));
  };

  function serveStatic(url: URL, res: ServerResponse) {
    if (!opts.staticDir) return send(res, 404, { message: 'not found' });
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const root = normalize(opts.staticDir).replace(/[\\/]+$/, '');
    const file = normalize(join(root, rel));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      // Like GitHub Pages: an address with no file gets 404.html (a copy of the app) with a 404 status.
      const page = join(root, '404.html');
      if (existsSync(page)) { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end(readFileSync(page)); return; }
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      const isApi = path.startsWith('/auth/v1/') || path.startsWith('/rest/v1/') || path.startsWith('/storage/v1/') || path === '/__state' || path === '/__seed-session';
      if (!isApi) return serveStatic(url, res);
      if (path === '/__seed-session' && req.method === 'POST') { // a browser check can add a session on "another device"
        const b = (await body(req)) ?? {};
        const seeded = state.users.get(String(b.email ?? ''));
        if (!seeded) return send(res, 404, { message: 'unknown email' });
        const at = typeof b.created_at === 'string' ? b.created_at : new Date().toISOString();
        state.sessions.push({ id: randomUUID(), uid: seeded, created_at: at, refreshed_at: at, user_agent: String(b.user_agent ?? '') });
        state.signIns.push({ uid: seeded, at, action: 'login' });
        return send(res, 201);
      }
      if (path === '/__state') return send(res, 200, { entries: [...state.entries.values()], plans: [...state.plans.values()], profiles: [...state.profiles.values()], groups: [...state.groups.values()], members: [...state.members.values()], invites: [...state.invites.values()], settlements: [...state.settlements.values()], cardLinks: [...state.cardLinks.values()], receipts: [...state.receipts.values()], objects: [...state.objects.entries()].map(([path, o]) => ({ path, bytes: o.bytes, owner: o.owner })), history: state.history, recoveries: state.recoveries, requests: state.requests.length });
      state.requests.push(`${req.method} ${path}${url.search}`);
      if (req.headers.apikey !== API_KEY) return send(res, 401, { message: 'No API key found in request' });
      if (state.failNext) { const f = state.failNext; state.failNext = null; return send(res, f.status, f.body); }

      // ---------- auth
      if (path === '/auth/v1/otp' && req.method === 'POST') {
        const b = await body(req);
        state.codes.set(b.email, state.otp);
        return send(res, 200, {});
      }
      if (path === '/auth/v1/verify' && req.method === 'POST') {
        const b = await body(req);
        if (state.codes.get(b.email) !== b.token) return send(res, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
        if (!state.users.has(b.email)) state.users.set(b.email, randomUUID());
        return send(res, 200, newSession(state.users.get(b.email)!, b.email));
      }
      if (path === '/auth/v1/token' && req.method === 'POST' && url.searchParams.get('grant_type') === 'refresh_token') {
        const b = await body(req);
        const r = state.refresh.get(b.refresh_token);
        if (!r) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' });
        state.refresh.delete(b.refresh_token); // refresh tokens rotate: each works once
        return send(res, 200, newSession(r.uid, r.email, r.sid)); // a refresh continues the same session
      }
      if (path === '/auth/v1/signup' && req.method === 'POST') {
        const b = await body(req);
        if (!state.signupsOpen) return send(res, 422, { code: 422, error_code: 'signup_disabled', msg: 'Signups not allowed for this instance' });
        if (typeof b.password === 'string' && b.password.length < 6) return send(res, 422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
        if (state.confirmSignups) {
          // with email confirmation on, the real service answers the same way for a known and an unknown address
          if (!state.users.has(b.email)) { state.users.set(b.email, randomUUID()); state.passwords.set(b.email, b.password); state.unconfirmed.add(b.email); }
          return send(res, 200, { id: state.users.get(b.email), email: b.email });
        }
        if (state.users.has(b.email)) return send(res, 422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
        state.users.set(b.email, randomUUID());
        state.passwords.set(b.email, b.password);
        return send(res, 200, newSession(state.users.get(b.email)!, b.email));
      }
      if (path === '/auth/v1/token' && req.method === 'POST' && url.searchParams.get('grant_type') === 'password') {
        const b = await body(req);
        if (state.passwords.get(b.email) !== b.password || b.password === undefined) return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (state.unconfirmed.has(b.email)) return send(res, 400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        return send(res, 200, newSession(state.users.get(b.email)!, b.email));
      }
      if (path === '/auth/v1/recover' && req.method === 'POST') {
        // The same answer for a known and an unknown address. For a known one the link's session is made here (the real service
        // makes it when the link is opened) and recorded as the fragment the page would be opened with.
        const b = await body(req);
        if (state.users.has(b.email) && !state.unconfirmed.has(b.email)) {
          const s = newSession(state.users.get(b.email)!, b.email);
          state.recoveries.push({ email: b.email, redirectTo: url.searchParams.get('redirect_to'),
            hash: `#access_token=${s.access_token}&expires_in=${s.expires_in}&refresh_token=${s.refresh_token}&token_type=bearer&type=recovery` });
        }
        return send(res, 200, {});
      }
      if (path === '/auth/v1/user' && req.method === 'GET') {
        const uid = uidOf(req);
        if (!uid) return send(res, 401, { code: 401, msg: 'invalid JWT' });
        return send(res, 200, { id: uid, email: [...state.users].find(([, id]) => id === uid)?.[0] });
      }
      if (path === '/auth/v1/user' && req.method === 'PUT') {
        const uid = uidOf(req);
        if (!uid) return send(res, 401, { code: 401, msg: 'invalid JWT' });
        const b = await body(req);
        const email = [...state.users].find(([, id]) => id === uid)?.[0];
        if (!email) return send(res, 404, { msg: 'User not found' });
        if (typeof b.password === 'string') {
          if (b.password.length < 6) return send(res, 422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 6 characters.' });
          if (state.passwords.get(email) === b.password) return send(res, 422, { code: 422, error_code: 'same_password', msg: 'New password should be different from the old password.' });
          state.passwords.set(email, b.password);
        }
        return send(res, 200, { id: uid, email });
      }
      if (path === '/auth/v1/logout' && req.method === 'POST') {
        // scope: local = this session, others = every other session of the user, global (the default) = all of them.
        const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''));
        const cur = m ? state.access.get(m[1]!) : undefined;
        if (!cur) return send(res, 401, { code: 401, msg: 'invalid JWT' });
        const scope = url.searchParams.get('scope') ?? 'global';
        const drop = (sid: string) => scope === 'local' ? sid === cur.sid : scope === 'others' ? sid !== cur.sid : true;
        for (const [k, v] of state.refresh) if (v.uid === cur.uid && drop(v.sid)) state.refresh.delete(k);
        // an access token already issued keeps working until it runs out, as with the real service; only the refresh tokens go
        return send(res, 204);
      }

      // ---------- rest
      const uid = uidOf(req);
      if (!uid) return send(res, 401, { code: 'PGRST301', details: null, hint: null, message: 'JWT expired' });

      if (path === '/rest/v1/entries') {
        if (req.method === 'GET') {
          return send(res, 200, page([...state.entries.values()].filter((r) => r.owner_id === uid || (r.group_id && active(r.group_id, uid))), url));
        }
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) {
            const existing = state.entries.get(r.id);
            if (r.owner_id !== uid || (existing && existing.owner_id !== uid)) return send(res, 403, rls('entries'));
            if (existing && existing.group_id && !active(existing.group_id, uid)) return send(res, 403, rls('entries'));
            const bad = !(r.amount > 0 && r.amount < 1e9) || !r.category || String(r.note ?? '').length > 500 || (r.method != null && !METHODS.includes(r.method));
            if (bad) return send(res, 400, { code: '23514', details: null, hint: null, message: 'new row for relation "entries" violates check constraint' });
            // Mirrors the keep_latest_edit trigger: a stale write is skipped before anything else is checked.
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            const problem = entryProblem({ group_id: null, paid_by: null, shares: null, ...r }, existing, uid);
            if (problem) return send(res, problem.status, problem.body);
            // mirrors keep_repeat_link (2.2): only a repeat's functions write the link, and a logged expense stays in its group
            if (('repeat_id' in r && r.repeat_id !== (existing?.repeat_id ?? null)) || ('repeat_month' in r && r.repeat_month !== (existing?.repeat_month ?? null))) return send(res, 403, rls('entries'));
            if (existing?.repeat_id && r.group_id !== existing.group_id) return send(res, 400, { code: '23514', details: null, hint: null, message: 'An expense logged from a repeat stays in its group' });
          }
          for (const r of rows) {
            const existing = state.entries.get(r.id);
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            const next = { group_id: null, paid_by: null, shares: null, share_of: null, ...r, repeat_id: existing?.repeat_id ?? null, repeat_month: existing?.repeat_month ?? null, note: r.note ?? '', synced_at: stamp() };
            state.entries.set(r.id, next);
            // mirrors the entries_delete_receipts trigger: deleting a payment deletes its photos
            if (next.deleted_at && !(existing && existing.deleted_at)) {
              for (const rc of state.receipts.values()) if (rc.entry_id === next.id && !rc.deleted_at) { rc.deleted_at = stamp(); rc.updated_at = new Date(Math.max(Date.now(), parseTs(rc.updated_at) + 1)).toISOString(); rc.synced_at = stamp(); }
            }
            // mirrors the entries_history trigger for shared expenses (created / edited / deleted)
            if (next.group_id) {
              const changes: any = {};
              if (!existing || existing.group_id !== next.group_id) state.history.push({ id: randomUUID(), entry_id: next.id, group_id: next.group_id, changed_by: uid, changed_at: stamp(), kind: 'created', changes: { amount: next.amount, category: next.category, note: next.note, entry_date: next.entry_date, paid_by: next.paid_by, shares: next.shares } });
              else {
                for (const k of ['amount', 'category', 'note', 'entry_date', 'paid_by', 'shares']) if (JSON.stringify(existing[k]) !== JSON.stringify(next[k])) changes[k] = { from: existing[k], to: next[k] };
                const del = next.deleted_at && !existing.deleted_at;
                if (Object.keys(changes).length || del) state.history.push({ id: randomUUID(), entry_id: next.id, group_id: next.group_id, changed_by: uid, changed_at: stamp(), kind: del ? 'deleted' : 'edited', changes });
              }
            }
          }
          return send(res, 201);
        }
      }

      if (path === '/rest/v1/groups' && req.method === 'GET') return send(res, 200, [...state.groups.values()].filter((g) => active(g.id, uid)));
      if (path === '/rest/v1/group_repeats' && req.method === 'GET') {
        if (state.repeatsTableMissing) return send(res, 404, { code: 'PGRST205', details: null, hint: null, message: "Could not find the table 'public.group_repeats' in the schema cache" });
        return send(res, 200, [...state.repeats.values()].filter((r) => active(r.group_id, uid)).sort((x, y) => (x.created_at < y.created_at ? -1 : 1)));
      }
      if (path === '/rest/v1/group_members' && req.method === 'GET') return send(res, 200, [...state.members.values()].filter((m) => active(m.group_id, uid)));
      if (path === '/rest/v1/group_invites' && req.method === 'GET') {
        return send(res, 200, [...state.invites.values()].filter((i) => active(i.group_id, uid) && member(i.group_id, uid).role === 'admin'));
      }
      if ((path === '/rest/v1/rpc/my_sessions' || path === '/rest/v1/rpc/my_sign_in_log') && req.method === 'POST') {
        if (state.signInFunctionsMissing) return send(res, 404, { code: 'PGRST202', message: 'Could not find the function in the schema cache' });
        if (path.endsWith('my_sessions')) {
          const sid = state.access.get(/^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '')?.sid;
          return send(res, 200, state.sessions.filter((x) => x.uid === uid).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20).map((x) => ({ id: x.id, created_at: x.created_at, refreshed_at: x.refreshed_at, user_agent: x.user_agent, is_current: x.id === sid })));
        }
        const limit = Math.min(100, Math.max(1, Number((await body(req))?.p_limit ?? 30)));
        return send(res, 200, state.signIns.filter((x) => x.uid === uid).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit).map((x) => ({ at: x.at, action: x.action })));
      }
      if (path.startsWith('/rest/v1/rpc/') && req.method === 'POST') {
        const out = rpc(path.slice('/rest/v1/rpc/'.length), (await body(req)) ?? {}, uid);
        return send(res, out.status, out.body === null ? undefined : out.body);
      }
      if (path === '/rest/v1/settlements') {
        if (req.method === 'GET') return send(res, 200, page([...state.settlements.values()].filter((r) => active(r.group_id, uid)), url));
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) {
            const existing = state.settlements.get(r.id);
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            const problem = settlementProblem(r, existing, uid);
            if (problem) return send(res, problem.status, problem.body);
          }
          for (const r of rows) {
            const existing = state.settlements.get(r.id);
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            state.settlements.set(r.id, { ...r, synced_at: stamp() });
          }
          return send(res, 201);
        }
      }

      if (path === '/rest/v1/card_links') {
        if (state.cardsMissing) return send(res, 404, { code: 'PGRST205', message: "Could not find the table 'public.card_links' in the schema cache" });
        if (req.method === 'GET') return send(res, 200, page([...state.cardLinks.values()].filter((r) => r.owner_id === uid), url));
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) {
            if (r.owner_id !== uid) return send(res, 403, rls('card_links'));
            if (r.how !== null && !METHODS.includes(r.how)) return send(res, 400, { code: '23514', message: 'new row for relation "card_links" violates check constraint "card_links_how_check"' });
            if ((r.amount === null) !== (r.day === null)) return send(res, 400, { code: '23514', message: 'new row for relation "card_links" violates check constraint "card_links_copy_whole"' });
            if (typeof r.ahead !== 'boolean' || 'dirty' in r) return send(res, 400, { code: 'PGRST204', message: 'a column of card_links is wrong' });
          }
          for (const r of rows) {
            const key = `${uid}|${r.id}`;
            const existing = state.cardLinks.get(key);
            if (!existing || parseTs(r.updated_at) >= parseTs(existing.updated_at)) state.cardLinks.set(key, { ...r, synced_at: stamp() });
          }
          return send(res, 201);
        }
      }

      if (path === '/rest/v1/receipts') {
        if (req.method === 'GET') return send(res, 200, page([...state.receipts.values()].filter((r) => r.owner_id === uid || entryVisible(r.entry_id, uid)), url));
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) {
            const existing = state.receipts.get(r.id);
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            const problem = receiptProblem(r, existing, uid);
            if (problem) return send(res, problem.status, problem.body);
          }
          for (const r of rows) {
            const existing = state.receipts.get(r.id);
            if (existing && parseTs(r.updated_at) < parseTs(existing.updated_at)) continue;
            state.receipts.set(r.id, { ...r, synced_at: stamp() });
          }
          return send(res, 201);
        }
      }
      if (path === '/rest/v1/entry_history' && req.method === 'GET') {
        const eid = /^eq\.(.+)$/.exec(url.searchParams.get('entry_id') ?? '')?.[1];
        const rows = state.history.filter((h) => (!eid || h.entry_id === eid) && active(h.group_id, uid)).sort((a, b) => (a.changed_at < b.changed_at ? 1 : -1));
        return send(res, 200, rows);
      }

      // ---------- Storage (private bucket "receipts"), outline of its policies
      const obj = /^\/storage\/v1\/object\/(authenticated\/)?receipts\/(.+)$/.exec(path);
      if (obj) {
        const objPath = decodeURIComponent(obj[2]!);
        if (req.method === 'POST' && !obj[1]) {
          const data = await rawBody(req);
          const row = [...state.receipts.values()].find((x) => x.path === objPath);
          if (objPath.split('/')[0] !== uid || !row || row.owner_id !== uid || row.deleted_at || row.purged_at) return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
          if (String(req.headers['content-type'] ?? '') !== 'image/jpeg') return send(res, 415, { statusCode: '415', error: 'invalid_mime_type', message: 'mime type is not supported' });
          if (data.length > 1048576) return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
          if (state.objects.has(objPath)) return send(res, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
          state.objects.set(objPath, { bytes: data.length, owner: uid, type: 'image/jpeg', data });
          return send(res, 200, { Key: `receipts/${objPath}` });
        }
        if (req.method === 'GET' && obj[1]) {
          const o = state.objects.get(objPath);
          if (!o || !canReadObject(objPath, uid)) return send(res, 404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
          res.writeHead(200, { 'Content-Type': o.type, 'Cache-Control': 'no-store' });
          return void res.end(o.data);
        }
        if (req.method === 'DELETE' && !obj[1]) {
          if (objPath.split('/')[0] !== uid || !state.objects.has(objPath)) return send(res, 404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
          state.objects.delete(objPath);
          return send(res, 200, { message: 'Successfully deleted' });
        }
      }

      if (path === '/rest/v1/profiles') {
        if (state.profilesTableMissing) return send(res, 404, { code: 'PGRST205', message: "Could not find the table 'public.profiles' in the schema cache" });
        if (req.method === 'GET') {
          const own = state.profiles.get(uid);
          return send(res, 200, own ? [{ name: own.name, whatsapp: own.whatsapp, updated_at: own.updated_at, email: own.email, user_id: own.user_id }] : []);
        }
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) if (r.user_id !== uid) return send(res, 403, rls('profiles'));
          for (const r of rows) {
            if (typeof r.name !== 'string' || r.name.length > 40) return send(res, 400, { code: '23514', message: 'new row for relation "profiles" violates check constraint "profiles_name_check"' });
            if (typeof r.whatsapp !== 'string' || (r.whatsapp !== '' && !/^\+91[6-9][0-9]{9}$/.test(r.whatsapp))) return send(res, 400, { code: '23514', message: 'new row for relation "profiles" violates check constraint "profiles_whatsapp_check"' });
          }
          for (const r of rows) {
            const old = state.profiles.get(uid);
            if (old && Date.parse(r.updated_at) < Date.parse(old.updated_at)) continue; // the latest change wins
            const email = [...state.users.entries()].find(([, id]) => id === uid)?.[0] ?? '';
            state.profiles.set(uid, { user_id: uid, name: r.name, email, whatsapp: r.whatsapp, updated_at: r.updated_at });
          }
          return send(res, 201);
        }
      }

      if (path === '/rest/v1/plan_blocks') {
        if (req.method === 'GET') {
          const eq = /^eq\.(.+)$/.exec(url.searchParams.get('block') ?? '')?.[1];
          const rows = [...state.plans.entries()].filter(([k, v]) => k.startsWith(`${uid}|`) && (!eq || v.block === eq)).map(([, v]) => v);
          return send(res, 200, rows);
        }
        if (req.method === 'POST') {
          const rows: any[] = await body(req);
          for (const r of rows) if (r.owner_id !== uid) return send(res, 403, rls('plan_blocks'));
          for (const r of rows) if (!KNOWN_BLOCKS.includes(r.block) || (state.cardsMissing && r.block === 'cards')) return send(res, 400, { code: '23514', message: 'new row for relation "plan_blocks" violates check constraint "plan_blocks_block_known"' });
          for (const r of rows) state.plans.set(`${uid}|${r.block}`, { block: r.block, imported_at: r.imported_at, payload: r.payload });
          return send(res, 201);
        }
      }
      return send(res, 404, { message: 'not found' });
    } catch (e) {
      send(res, 500, { message: String(e) });
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    state,
    expireAllAccess() { for (const v of state.access.values()) v.exp = 0; },
    close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}
export type Mock = Awaited<ReturnType<typeof startMock>>;
