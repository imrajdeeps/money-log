-- Money Log, Releases 1 and 2 — access-rule tests.
--
-- HOW TO RUN: after schema.sql, paste this whole file into the Supabase SQL Editor and Run.
-- It creates throw-away users, groups and rows INSIDE a transaction and ends with ROLLBACK,
-- so nothing is kept. Every check prints a NOTICE: PASS ...; the first failure stops the run
-- with an error that starts with FAIL. A pass shows no error and ends with a result table holding the single word
-- "ALL ACCESS TESTS PASSED" (Supabase's SQL Editor does not display NOTICE messages; psql prints them as well).
--
-- Two kinds of checks:
--   1. Structure: the exact policies, grants and triggers exist (so a weakened rule is caught even where another
--      rule would happen to hide the effect).
--   2. Behaviour: as user A, user B and an anonymous visitor, try to read and write each other's rows.
--
-- Run it again after any change to schema.sql.

begin;

-- two fake users (ids are fixed so the checks below can name them)
insert into auth.users (id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- helper: act as a signed-in user (role + jwt claims), or as an anonymous visitor
create or replace function pg_temp.act_as(uid text) returns void language plpgsql as $$
begin
  if uid is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;
grant execute on function pg_temp.act_as(text) to public;

-- helper: run a statement and report whether it raised an error
create or replace function pg_temp.fails(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return true;
end $$;
grant execute on function pg_temp.fails(text) to public;

-- helper: row count for a query
create or replace function pg_temp.n(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute 'select count(*) from (' || q || ') s' into c;
  return c;
end $$;
grant execute on function pg_temp.n(text) to public;

-- helper: remove a stored file the way Supabase's own Storage service does it. Supabase blocks plain SQL deletes on its storage
-- tables (error 42501, "Use the Storage API instead"), unless the Storage service has set the switch below for that statement.
-- The switch is set only around this one delete, and the delete still runs as the current user, so the receipts policy still
-- decides which files that user may remove. Returns how many files were removed.
create or replace function pg_temp.storage_delete(p_name text) returns int language plpgsql as $$
declare removed int;
begin
  perform set_config('storage.allow_delete_query', 'true', true);
  delete from storage.objects where name = p_name;
  get diagnostics removed = row_count;
  perform set_config('storage.allow_delete_query', 'false', true);
  return removed;
end $$;
grant execute on function pg_temp.storage_delete(text) to public;

do $$
declare
  a constant text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b constant text := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  e1 constant text := '11111111-1111-4111-8111-111111111111';
  e2 constant text := '33333333-3333-4333-8333-333333333333';
  t0 timestamptz;
  t1 timestamptz;
  n bigint;
  tbl text;
  pol record;
begin
  -- =========================================================================
  -- 1. STRUCTURE (checked as the script's own role, before acting as anyone)
  -- =========================================================================
  if (select count(*) from pg_policies where schemaname = 'public' and tablename in ('entries', 'plan_blocks')) <> 8 then
    raise exception 'FAIL expected exactly 8 policies (4 per table), found %',
      (select count(*) from pg_policies where schemaname = 'public' and tablename in ('entries', 'plan_blocks'));
  end if;

  for pol in select * from pg_policies where schemaname = 'public' and tablename in ('entries', 'plan_blocks') loop
    if pol.roles::text <> '{authenticated}' or pol.permissive <> 'PERMISSIVE' then
      raise exception 'FAIL policy % must be a permissive policy for role authenticated only (roles %)', pol.policyname, pol.roles;
    end if;
    if pol.cmd in ('SELECT', 'UPDATE', 'DELETE') and (pol.qual is null or position('owner_id' in pol.qual) = 0 or position('auth.uid()' in pol.qual) = 0) then
      raise exception 'FAIL policy % does not restrict rows to owner_id = auth.uid() (using: %)', pol.policyname, pol.qual;
    end if;
    if pol.cmd in ('INSERT', 'UPDATE') and (pol.with_check is null or position('owner_id' in pol.with_check) = 0 or position('auth.uid()' in pol.with_check) = 0) then
      raise exception 'FAIL policy % does not restrict new rows to owner_id = auth.uid() (with check: %)', pol.policyname, pol.with_check;
    end if;
  end loop;
  if (select count(distinct cmd) from pg_policies where schemaname = 'public' and tablename = 'entries') <> 4
     or (select count(distinct cmd) from pg_policies where schemaname = 'public' and tablename = 'plan_blocks') <> 4 then
    raise exception 'FAIL each table needs one policy per command (select, insert, update, delete)';
  end if;
  raise notice 'PASS exactly one owner-only policy per command on both tables, for authenticated only';

  foreach tbl in array array['public.entries', 'public.plan_blocks'] loop
    if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = tbl::regclass) then
      raise exception 'FAIL row-level security is not enabled and forced on %', tbl;
    end if;
    if has_table_privilege('anon', tbl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'FAIL role anon holds a privilege on %', tbl;
    end if;
    if not (has_table_privilege('authenticated', tbl, 'SELECT') and has_table_privilege('authenticated', tbl, 'INSERT')
        and has_table_privilege('authenticated', tbl, 'UPDATE') and has_table_privilege('authenticated', tbl, 'DELETE')) then
      raise exception 'FAIL role authenticated is missing select/insert/update/delete on %', tbl;
    end if;
    if has_table_privilege('authenticated', tbl, 'TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'FAIL role authenticated holds TRUNCATE, REFERENCES or TRIGGER on % (TRUNCATE ignores row-level security)', tbl;
    end if;
  end loop;
  raise notice 'PASS row-level security forced; anon has no privileges; authenticated has only select/insert/update/delete';

  if (select count(*) from pg_trigger where tgrelid = 'public.entries'::regclass and not tgisinternal
        and tgname in ('entries_touch_synced_at', 'entries_keep_latest_edit')) <> 2 then
    raise exception 'FAIL the entries triggers (synced_at stamp, latest-edit rule) are missing';
  end if;
  raise notice 'PASS entries triggers present';

  -- =========================================================================
  -- 2. BEHAVIOUR
  -- =========================================================================
  -- ---- A writes -------------------------------------------------------------
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount, note, method)
    values (e1::uuid, a::uuid, '2026-11-09', 'Rent', 9000, '[UPI] test', 'UPI');
  insert into public.plan_blocks (owner_id, block, payload) values (a::uuid, 'budget', '{"k":1}');
  select synced_at into t0 from public.entries where id = e1::uuid;
  raise notice 'PASS A can insert and read own entry and plan block';

  -- ---- A can update own row; server stamps synced_at forward -------------------
  update public.entries set note = '[UPI] edited', updated_at = now() + interval '1 minute' where id = e1::uuid;
  select synced_at into t1 from public.entries where id = e1::uuid;
  if not (t1 > t0) then raise exception 'FAIL synced_at did not move forward on update'; end if;
  raise notice 'PASS synced_at moves forward on update';

  -- ---- latest edit wins: an older write is ignored, newer and equal ones apply ---
  update public.entries set note = 'stale', updated_at = now() - interval '1 hour' where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 0 or (select note from public.entries where id = e1::uuid) is distinct from '[UPI] edited' then
    raise exception 'FAIL an older edit overwrote a newer one'; end if;
  insert into public.entries (id, owner_id, entry_date, category, amount, note, updated_at)
    values (e1::uuid, a::uuid, '2026-11-09', 'Rent', 9000, 'stale upsert', now() - interval '1 hour')
    on conflict (id) do update set note = excluded.note, updated_at = excluded.updated_at;
  if (select note from public.entries where id = e1::uuid) is distinct from '[UPI] edited' then
    raise exception 'FAIL an older upsert overwrote a newer edit'; end if;
  update public.entries set note = '[UPI] edited again', updated_at = (select updated_at from public.entries where id = e1::uuid) where id = e1::uuid;
  if (select note from public.entries where id = e1::uuid) is distinct from '[UPI] edited again' then
    raise exception 'FAIL an edit with an equal timestamp was refused'; end if;
  update public.entries set note = '[UPI] edited', updated_at = now() + interval '2 minutes' where id = e1::uuid;
  if (select note from public.entries where id = e1::uuid) is distinct from '[UPI] edited' then
    raise exception 'FAIL a newer edit was refused'; end if;
  raise notice 'PASS latest edit wins on the server (older ignored, equal and newer applied)';

  -- ---- A cannot hand a row to B, nor insert as B -------------------------------
  if not pg_temp.fails(format('update public.entries set owner_id = %L where id = %L', b, e1)) then
    raise exception 'FAIL A could change owner_id of own row to B'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 1)$q$, b)) then
    raise exception 'FAIL A could insert a row owned by B'; end if;
  if not pg_temp.fails(format($q$insert into public.plan_blocks (owner_id, block, payload) values (%L, 'planted', '{}')$q$, b)) then
    raise exception 'FAIL A could insert a plan block owned by B'; end if;
  if not pg_temp.fails(format($q$update public.plan_blocks set owner_id = %L where block = 'budget'$q$, b)) then
    raise exception 'FAIL A could hand a plan block to B'; end if;
  raise notice 'PASS A cannot create or hand over rows owned by B (entries and plan blocks)';

  -- ---- B sees and touches nothing of A's --------------------------------------
  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.entries') <> 0 then raise exception 'FAIL B can read A entries'; end if;
  if pg_temp.n('select 1 from public.plan_blocks') <> 0 then raise exception 'FAIL B can read A plan block'; end if;
  update public.entries set note = 'hacked' where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B updated A entry (% rows)', n; end if;
  delete from public.entries where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B deleted A entry (% rows)', n; end if;
  update public.plan_blocks set payload = '{"k":2}' where block = 'budget';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B updated A plan block'; end if;
  delete from public.plan_blocks where block = 'budget';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B deleted A plan block'; end if;
  raise notice 'PASS B cannot read, update or delete A rows';

  -- ---- B cannot overwrite A's rows through an upsert on the same key -------------
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (%L, %L, '2026-11-09', 'Rent', 1)
      on conflict (id) do update set amount = excluded.amount, owner_id = excluded.owner_id$q$, e1, b)) then
    raise exception 'FAIL B upsert onto A row did not error'; end if;
  if not pg_temp.fails(format($q$insert into public.plan_blocks (owner_id, block, payload) values (%L, 'budget', '{"k":9}')
      on conflict (owner_id, block) do update set payload = excluded.payload, owner_id = %L$q$, a, b)) then
    raise exception 'FAIL B upsert onto A plan block did not error'; end if;
  raise notice 'PASS B cannot take over A rows by upsert';

  -- ---- B has a private space of their own -------------------------------------
  insert into public.entries (id, owner_id, entry_date, category, amount)
    values (e2::uuid, b::uuid, '2026-11-09', 'Groceries', 50);
  if pg_temp.n('select 1 from public.entries') <> 1 then raise exception 'FAIL B should see exactly own 1 row'; end if;
  raise notice 'PASS B sees only own rows';

  -- ---- A still sees only own, untouched rows ----------------------------------
  perform pg_temp.act_as(a);
  if pg_temp.n('select 1 from public.entries') <> 1 then raise exception 'FAIL A should see exactly own 1 row'; end if;
  if (select note from public.entries where id = e1::uuid) is distinct from '[UPI] edited' then raise exception 'FAIL A row was changed by someone else'; end if;
  if (select payload->>'k' from public.plan_blocks where block = 'budget') is distinct from '1' then raise exception 'FAIL A plan block was changed'; end if;
  if pg_temp.n('select 1 from public.plan_blocks') <> 1 then raise exception 'FAIL A should see exactly own 1 plan block'; end if;
  raise notice 'PASS A rows untouched';

  -- ---- anonymous visitors get nothing -----------------------------------------
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select 1 from public.entries') then raise exception 'FAIL anon could select entries'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 1)$q$, a)) then
    raise exception 'FAIL anon could insert entry'; end if;
  if not pg_temp.fails('select 1 from public.plan_blocks') then raise exception 'FAIL anon could select plan blocks'; end if;
  if not pg_temp.fails(format($q$insert into public.plan_blocks (owner_id, block, payload) values (%L, 'anon', '{}')$q$, a)) then
    raise exception 'FAIL anon could insert a plan block'; end if;
  raise notice 'PASS anonymous role has no access';

  -- ---- signed-in role but no user id in the token: nothing ----------------------
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if pg_temp.n('select 1 from public.entries') <> 0 then raise exception 'FAIL token without sub can read rows'; end if;
  if pg_temp.n('select 1 from public.plan_blocks') <> 0 then raise exception 'FAIL token without sub can read plan blocks'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 1)$q$, a)) then
    raise exception 'FAIL token without sub could insert'; end if;
  raise notice 'PASS token without a user id gets nothing';

  -- ---- data checks ------------------------------------------------------------
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 0)$q$, a)) then
    raise exception 'FAIL amount 0 accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', -5)$q$, a)) then
    raise exception 'FAIL negative amount accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, method) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 5, 'Bitcoin')$q$, a)) then
    raise exception 'FAIL unknown method accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, note) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 5, repeat('x', 501))$q$, a)) then
    raise exception 'FAIL 501-character note accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', '', 5)$q$, a)) then
    raise exception 'FAIL empty category accepted'; end if;
  raise notice 'PASS bad amounts, methods, notes and categories are refused';
end $$;

-- =====================================================================================
-- Release 2: shared groups
-- Cast: A (group admin), B (member), C (stranger, never joins), D (joins later), plus 19 filler users for the size limit.
-- =====================================================================================
reset role;
-- helper: the error message a statement raises (empty when it succeeds)
create or replace function pg_temp.errmsg(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlerrm;
end $$;
grant execute on function pg_temp.errmsg(text) to public;

insert into auth.users (id) values
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');

do $$
declare
  a constant text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b constant text := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  c constant text := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  d constant text := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  p1  constant text := '10000000-0000-4000-8000-000000000001';
  e1  constant text := '20000000-0000-4000-8000-000000000001';
  e2  constant text := '20000000-0000-4000-8000-000000000002';
  e3  constant text := '20000000-0000-4000-8000-000000000003';
  e4  constant text := '20000000-0000-4000-8000-000000000004';
  s1  constant text := '30000000-0000-4000-8000-000000000001';
  s2  constant text := '30000000-0000-4000-8000-000000000002';
  s3  constant text := '30000000-0000-4000-8000-000000000003';
  gid uuid; gid2 uuid; gid3 uuid; gid4 uuid; gid5 uuid; gid6 uuid;
  u1 constant text := '00000000-0000-4000-8000-000000000001';
  u2 constant text := '00000000-0000-4000-8000-000000000002';
  xx constant text := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  m1 text; m2 text;
  code text; code2 text; newcode text;
  n bigint;
  tbl text;
  fn text;
  pol record;
  i int;
  u text;
  rpc constant text[] := array['create_group(text,text,text)', 'join_group(text,text)', 'reset_invite(uuid)', 'leave_group(uuid)',
                               'remove_member(uuid,uuid)', 'make_admin(uuid,uuid)', 'revoke_admin(uuid,uuid)', 'make_primary_admin(uuid,uuid)', 'claim_primary_admin(uuid)',
                               'circle_new_invite()', 'circle_join(text)', 'circle_remove(uuid)', 'my_circle()', 'set_display_name(uuid,text)',
                               'set_trip_dates(uuid,date,date)', 'set_group_closed(uuid,boolean)', 'set_usual_split(uuid,jsonb)', 'set_group_simplify(uuid,boolean)'];
  internal constant text[] := array['group_balance(uuid,uuid)', 'was_group_member(uuid,uuid)', 'new_invite_code()',
                                    'validate_entry_group()', 'validate_settlement()', 'names_former_member(uuid,uuid,jsonb)', 'enforce_row_cap()', 'circle_link_count(uuid)'];
  helpers constant text[] := array['is_group_member(uuid)', 'is_group_admin(uuid)', 'is_primary_admin(uuid)'];
  shared_row constant text := $q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
                                 values (gen_random_uuid(), %L, '2026-11-09', 'Dinner', %s, %L, %L, %L::jsonb)$q$;
begin
  -- =========================================================================
  -- 1. STRUCTURE
  -- =========================================================================
  for tbl in select unnest(array['groups', 'group_members', 'group_invites']) loop
    if (select count(*) from pg_policies where schemaname = 'public' and tablename = tbl) <> 1
       or (select count(*) from pg_policies where schemaname = 'public' and tablename = tbl and cmd = 'SELECT') <> 1 then
      raise exception 'FAIL % must have exactly one policy, for SELECT', tbl;
    end if;
  end loop;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'settlements') <> 4
     or (select count(distinct cmd) from pg_policies where schemaname = 'public' and tablename = 'settlements') <> 4 then
    raise exception 'FAIL settlements needs one policy per command';
  end if;
  for pol in select * from pg_policies where schemaname = 'public' and tablename in ('groups', 'group_members', 'group_invites', 'settlements') loop
    if pol.roles::text <> '{authenticated}' or pol.permissive <> 'PERMISSIVE' then
      raise exception 'FAIL policy % must be permissive and for role authenticated only', pol.policyname;
    end if;
    if pol.cmd in ('SELECT', 'UPDATE', 'DELETE') and (pol.qual is null or position('is_group_' in pol.qual) = 0) then
      raise exception 'FAIL policy % does not restrict rows to group members (using: %)', pol.policyname, pol.qual;
    end if;
    if pol.cmd in ('INSERT', 'UPDATE') and (pol.with_check is null or position('created_by' in pol.with_check) = 0 or position('auth.uid()' in pol.with_check) = 0) then
      raise exception 'FAIL policy % does not tie new rows to the signed-in user (with check: %)', pol.policyname, pol.with_check;
    end if;
  end loop;
  -- entries: reading is widened to group members, writing is not
  if (select qual from pg_policies where schemaname = 'public' and tablename = 'entries' and cmd = 'SELECT') not like '%is_group_member%' then
    raise exception 'FAIL entries_select does not extend reading to group members'; end if;
  for pol in select * from pg_policies where schemaname = 'public' and tablename = 'entries' and cmd in ('INSERT', 'UPDATE', 'DELETE') loop
    if position('owner_id' in coalesce(pol.qual, '') || coalesce(pol.with_check, '')) = 0 then
      raise exception 'FAIL entries policy % lost its owner_id check', pol.policyname; end if;
    if position('is_group_member' in coalesce(pol.qual, '') || coalesce(pol.with_check, '')) = 0 then
      raise exception 'FAIL entries policy % does not require current membership for shared rows', pol.policyname; end if;
  end loop;
  raise notice 'PASS group policies: members-only reads, creator-only writes, owner check kept on entries';

  foreach tbl in array array['public.groups', 'public.group_members', 'public.group_invites', 'public.settlements'] loop
    if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = tbl::regclass) then
      raise exception 'FAIL row-level security is not enabled and forced on %', tbl; end if;
    if has_table_privilege('anon', tbl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'FAIL role anon holds a privilege on %', tbl; end if;
    if has_table_privilege('authenticated', tbl, 'TRUNCATE,REFERENCES,TRIGGER') then
      raise exception 'FAIL role authenticated holds TRUNCATE, REFERENCES or TRIGGER on %', tbl; end if;
    if not has_table_privilege('authenticated', tbl, 'SELECT') then
      raise exception 'FAIL role authenticated cannot select %', tbl; end if;
  end loop;
  foreach tbl in array array['public.groups', 'public.group_members', 'public.group_invites'] loop
    if has_table_privilege('authenticated', tbl, 'INSERT,UPDATE,DELETE') then
      raise exception 'FAIL role authenticated can write % directly; it must go through the functions', tbl; end if;
  end loop;
  raise notice 'PASS group tables: row-level security forced, anon locked out, group tables are read-only to users';

  foreach fn in array rpc || internal || helpers loop
    if has_function_privilege('anon', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL anon can execute %', fn; end if;
    if has_function_privilege('public', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL everyone (public) can execute %', fn; end if;
    if not (select exists (select 1 from pg_proc p, unnest(p.proconfig) cfg
                            where p.oid = ('public.' || fn)::regprocedure and cfg like 'search_path=%')) then
      raise exception 'FAIL % does not pin its search_path', fn; end if;
  end loop;
  foreach fn in array rpc || helpers loop
    if not has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL authenticated cannot execute %', fn; end if;
  end loop;
  foreach fn in array internal loop
    if has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL authenticated can execute internal function %', fn; end if;
  end loop;
  if not (select prosecdef from pg_proc where oid = 'public.group_balance(uuid,uuid)'::regprocedure)
     or not (select exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = 'public.group_balance(uuid,uuid)'::regprocedure and cfg = 'row_security=off')) then
    raise exception 'FAIL group_balance must be security definer with row_security off'; end if;
  raise notice 'PASS functions: anon and public cannot run any; users run only the app functions; search_path pinned';

  if (select count(*) from pg_trigger where not tgisinternal and tgname in
        ('entries_validate_group', 'settlements_validate', 'settlements_touch_synced_at', 'settlements_keep_latest_edit', 'entries_cap', 'settlements_cap')) <> 6 then
    raise exception 'FAIL group validation, row-cap or sync triggers are missing'; end if;
  foreach fn in array array['leave_group', 'remove_member', 'make_admin', 'revoke_admin', 'make_primary_admin', 'claim_primary_admin', 'join_group'] loop
    if not exists (select 1 from pg_proc p where p.proname = fn and p.pronamespace = 'public'::regnamespace
                    and position('for update' in p.prosrc) > 0 and position('public.groups g' in p.prosrc) > 0) then
      raise exception 'FAIL % does not lock the group row before changing membership', fn; end if;
  end loop;
  raise notice 'PASS group triggers present; membership changes lock the group';

  -- the group functions read membership across users, so their owner must be a role that row-level security does not
  -- apply to (Supabase's postgres role is one); otherwise they would silently see too little, or recurse
  if not (select r.rolbypassrls or r.rolsuper from pg_proc p join pg_roles r on r.oid = p.proowner
           where p.oid = 'public.is_group_member(uuid)'::regprocedure) then
    raise exception 'FAIL the group functions are owned by a role that does not bypass row-level security. Run schema.sql as the postgres role (the SQL Editor does).';
  end if;
  raise notice 'PASS group functions are owned by a role that bypasses row-level security';

  -- =========================================================================
  -- 2. BEHAVIOUR: creating, joining
  -- =========================================================================
  perform pg_temp.act_as(a);
  gid := public.create_group('Home', 'family', 'Asha');
  if pg_temp.n('select 1 from public.groups') <> 1 or pg_temp.n('select 1 from public.group_members') <> 1
     or pg_temp.n('select 1 from public.group_invites') <> 1 then
    raise exception 'FAIL A should see own new group, membership and invite'; end if;
  if (select role from public.group_members where group_id = gid and user_id = a::uuid) <> 'admin' then
    raise exception 'FAIL creator is not admin'; end if;
  select i.code into code from public.group_invites i where i.group_id = gid;
  raise notice 'PASS A creates a group and becomes its admin';

  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.groups') <> 0 or pg_temp.n('select 1 from public.group_members') <> 0
     or pg_temp.n('select 1 from public.group_invites') <> 0 or pg_temp.n('select 1 from public.settlements') <> 0 then
    raise exception 'FAIL B (not a member) can see group data'; end if;
  if not pg_temp.fails($q$select public.join_group('000000000000', 'Ravi')$q$) then raise exception 'FAIL B joined with a made-up code'; end if;
  if not pg_temp.fails($q$select public.join_group('', 'Ravi')$q$) then raise exception 'FAIL B joined with an empty code'; end if;
  if not pg_temp.fails(format($q$select public.join_group(%L, '')$q$, code)) then raise exception 'FAIL B joined without a display name'; end if;
  if not pg_temp.fails(format($q$insert into public.group_members (group_id, user_id, display_name) values (%L, %L, 'Ravi')$q$, gid, b)) then
    raise exception 'FAIL B added self to group_members directly'; end if;
  if not pg_temp.fails(format($q$update public.groups set name = 'mine' where id = %L$q$, gid)) then raise exception 'FAIL B updated a group directly'; end if;
  if not pg_temp.fails(format($q$insert into public.group_invites (group_id, code, expires_at) values (%L, 'abcdefabcdef', now() + interval '1 day') on conflict (group_id) do update set code = excluded.code$q$, gid)) then
    raise exception 'FAIL B wrote an invite directly'; end if;
  if not pg_temp.fails($q$insert into public.groups (name, kind) values ('x', 'trip')$q$) then raise exception 'FAIL B inserted a group directly'; end if;
  raise notice 'PASS a stranger sees nothing and cannot join or write group tables';

  -- the code is accepted with dashes and capitals; B becomes a plain member who cannot see the code
  perform public.join_group(upper(substr(code, 1, 4) || '-' || substr(code, 5, 4) || '-' || substr(code, 9, 4)), 'Ravi');
  if pg_temp.n('select 1 from public.groups') <> 1 or pg_temp.n('select 1 from public.group_members') <> 2 then
    raise exception 'FAIL B should see the group and 2 members after joining'; end if;
  if pg_temp.n('select 1 from public.group_invites') <> 0 then raise exception 'FAIL a plain member can read the invite code'; end if;
  if (select role from public.group_members where group_id = gid and user_id = b::uuid) <> 'member' then raise exception 'FAIL joiner is not a plain member'; end if;
  if not pg_temp.fails(format($q$update public.group_members set role = 'admin' where group_id = %L and user_id = %L$q$, gid, b)) then
    raise exception 'FAIL B promoted self'; end if;
  if not pg_temp.fails(format($q$select public.reset_invite(%L)$q$, gid)) then raise exception 'FAIL a member reset the invite'; end if;
  if not pg_temp.fails(format($q$select public.make_admin(%L, %L)$q$, gid, b)) then raise exception 'FAIL a member made someone admin'; end if;
  if not pg_temp.fails(format($q$select public.remove_member(%L, %L)$q$, gid, a)) then raise exception 'FAIL a member removed the admin'; end if;
  raise notice 'PASS B joins by code (any case, with dashes), sees members but not the code, cannot use admin functions';

  -- expired and reset codes
  reset role;
  update public.group_invites set expires_at = now() - interval '1 minute' where group_id = gid;
  perform pg_temp.act_as(d);
  if not pg_temp.fails(format($q$select public.join_group(%L, 'Dev')$q$, code)) then raise exception 'FAIL D joined with an expired code'; end if;
  perform pg_temp.act_as(a);
  newcode := public.reset_invite(gid);
  if newcode = code or newcode !~ '^[0-9a-f]{12}$' then raise exception 'FAIL reset_invite did not make a fresh code'; end if;
  perform pg_temp.act_as(d);
  if not pg_temp.fails(format($q$select public.join_group(%L, 'Dev')$q$, code)) then raise exception 'FAIL D joined with the replaced code'; end if;
  raise notice 'PASS an expired or replaced code stops working; an admin can reset it';
  code := newcode;

  -- =========================================================================
  -- 3. BEHAVIOUR: shared expenses
  -- =========================================================================
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (e1::uuid, a::uuid, '2026-11-09', 'Dinner', 100, gid, a::uuid, jsonb_build_object(a, 50, b, 50));
  insert into public.entries (id, owner_id, entry_date, category, amount) values (p1::uuid, a::uuid, '2026-11-09', 'Rent', 9000);

  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.entries where id = %L', e1)) <> 1 then raise exception 'FAIL member B cannot read the shared expense'; end if;
  if pg_temp.n(format('select 1 from public.entries where id = %L', p1)) <> 0 then raise exception 'FAIL member B can read A private entry'; end if;
  update public.entries set note = 'hacked' where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B edited A shared expense'; end if;
  delete from public.entries where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B deleted A shared expense'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
      values (gen_random_uuid(), %L, '2026-11-09', 'Dinner', 10, %L, %L, %L::jsonb)$q$, a, gid, a, jsonb_build_object(a, 10)::text)) then
    raise exception 'FAIL B created a shared expense in A name'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
      values (%L, %L, '2026-11-09', 'Dinner', 1, %L, %L, %L::jsonb) on conflict (id) do update set amount = excluded.amount$q$,
      e1, b, gid, b, jsonb_build_object(b, 1)::text)) then
    raise exception 'FAIL B took over A shared expense by upsert'; end if;
  raise notice 'PASS a member reads shared expenses but cannot read private ones, or edit, delete or take over A rows';

  perform pg_temp.act_as(c);
  if pg_temp.n('select 1 from public.entries') <> 0 then raise exception 'FAIL stranger C can read entries'; end if;
  if not pg_temp.fails(format(shared_row, c, 10, gid, c, jsonb_build_object(c, 10)::text)) then
    raise exception 'FAIL stranger C wrote into the group'; end if;
  raise notice 'PASS a stranger sees no entries and cannot write into the group';

  -- validation of shared expenses (as A)
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(a, 50, b, 40)::text)) then raise exception 'FAIL shares that do not add up were accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(a, 50, c, 50)::text)) then raise exception 'FAIL a share for a non-member was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, c, jsonb_build_object(a, 100)::text)) then raise exception 'FAIL a non-member payer was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, '[50,50]')) then raise exception 'FAIL shares given as a list were accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(a, 150, b, -50)::text)) then raise exception 'FAIL a negative share was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(a, 50.001, b, 49.999)::text)) then raise exception 'FAIL a share with 3 decimals was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, '{"not-a-user": 100}')) then raise exception 'FAIL a share keyed by a non-uuid was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(upper(a), 100)::text)) then raise exception 'FAIL an upper-case user id key was accepted'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, '{"' || a || '": "100"}')) then raise exception 'FAIL a share given as text was accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, shares) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 5, %L::jsonb)$q$, a, jsonb_build_object(a, 5)::text)) then
    raise exception 'FAIL a private entry with shares was accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, paid_by) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 5, %L)$q$, a, a)) then
    raise exception 'FAIL a private entry with paid_by was accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id) values (gen_random_uuid(), %L, '2026-11-09', 'Rent', 5, %L)$q$, a, gid)) then
    raise exception 'FAIL a shared expense without paid_by and shares was accepted'; end if;
  -- an edit that breaks the sum is refused too
  if not pg_temp.fails(format($q$update public.entries set amount = 120 where id = %L$q$, e1)) then raise exception 'FAIL editing the amount without the shares was accepted'; end if;
  update public.entries set amount = 120, shares = jsonb_build_object(a, 60, b, 60), updated_at = now() + interval '1 minute' where id = e1::uuid;
  update public.entries set amount = 100, shares = jsonb_build_object(a, 50, b, 50), updated_at = now() + interval '2 minutes' where id = e1::uuid;
  raise notice 'PASS shared expenses must name members, add up to the amount, and stay consistent through edits';

  -- A is not in B's own group; A cannot move a private entry into it, and cannot read it
  perform pg_temp.act_as(b);
  gid2 := public.create_group('Goa trip', 'trip', 'Ravi');
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (e3::uuid, b::uuid, '2026-11-09', 'Travel', 10, gid2, b::uuid, jsonb_build_object(b, 10));
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.entries where group_id = %L', gid2)) <> 0 then raise exception 'FAIL A can read a group A is not in'; end if;
  if not pg_temp.fails(format($q$update public.entries set group_id = %L, paid_by = %L, shares = %L::jsonb where id = %L$q$, gid2, b, jsonb_build_object(b, 9000)::text, p1)) then
    raise exception 'FAIL A moved a private entry into a group A is not in'; end if;
  if not pg_temp.fails(format(shared_row, a, 10, gid2, b, jsonb_build_object(b, 10)::text)) then raise exception 'FAIL A wrote into a group A is not in'; end if;
  raise notice 'PASS groups are separate: a member of one cannot read or write another';

  -- B's own shared expense in the family group
  perform pg_temp.act_as(b);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (e2::uuid, b::uuid, '2026-11-09', 'Groceries', 60, gid, b::uuid, jsonb_build_object(a, 30, b, 30));
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.entries where id = %L', e2)) <> 1 then raise exception 'FAIL A cannot read B shared expense'; end if;
  update public.entries set note = 'hacked' where id = e2::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL A edited B shared expense'; end if;
  raise notice 'PASS each member edits only the expenses they created';

  -- =========================================================================
  -- 4. BEHAVIOUR: settlements and balances
  -- =========================================================================
  reset role;
  -- E1: A paid 100 split 50/50. E2: B paid 60 split 30/30. Net: A +20, B -20.
  if public.group_balance(gid, a::uuid) <> 20 or public.group_balance(gid, b::uuid) <> -20 then
    raise exception 'FAIL balances are % and %, expected 20 and -20', public.group_balance(gid, a::uuid), public.group_balance(gid, b::uuid); end if;
  raise notice 'PASS balances add up (A +20, B -20)';

  perform pg_temp.act_as(b);
  insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (s1::uuid, gid, b::uuid, a::uuid, 15, '2026-11-09');
  if (select created_by from public.settlements where id = s1::uuid) <> b::uuid then raise exception 'FAIL created_by was not the signed-in user'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid, a, c)) then
    raise exception 'FAIL B recorded a settlement between A and a stranger'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date, created_by) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09', %L)$q$, gid, b, a, a)) then
    raise exception 'FAIL B recorded a settlement in A name'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid, b, b)) then
    raise exception 'FAIL a settlement from someone to themselves was accepted'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 0, '2026-11-09')$q$, gid, b, a)) then
    raise exception 'FAIL a zero settlement was accepted'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n('select 1 from public.settlements') <> 1 then raise exception 'FAIL A cannot read B settlement'; end if;
  update public.settlements set amount = 1 where id = s1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL A edited a settlement B recorded'; end if;
  delete from public.settlements where id = s1::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL A deleted a settlement B recorded'; end if;
  perform pg_temp.act_as(c);
  if pg_temp.n('select 1 from public.settlements') <> 0 then raise exception 'FAIL stranger C can read settlements'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid, c, a)) then
    raise exception 'FAIL stranger C recorded a settlement'; end if;
  raise notice 'PASS settlements: only a party to it records it, members read it, only its creator changes it';

  -- leaving needs a zero balance
  reset role;
  if public.group_balance(gid, b::uuid) <> -5 then raise exception 'FAIL B balance should be -5, is %', public.group_balance(gid, b::uuid); end if;
  perform pg_temp.act_as(b);
  if not pg_temp.fails(format($q$select public.leave_group(%L)$q$, gid)) then raise exception 'FAIL B left with an unsettled balance'; end if;
  insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (s2::uuid, gid, b::uuid, a::uuid, 5, '2026-11-09');
  perform public.leave_group(gid);
  if pg_temp.n('select 1 from public.groups') <> 1 then raise exception 'FAIL B should still see the Goa trip group only'; end if;
  if pg_temp.n(format('select 1 from public.group_members where group_id = %L', gid)) <> 0
     or pg_temp.n(format('select 1 from public.settlements where group_id = %L', gid)) <> 0
     or pg_temp.n(format('select 1 from public.entries where group_id = %L and owner_id <> %L', gid, b)) <> 0 then
    raise exception 'FAIL B still sees the family group after leaving'; end if;
  if pg_temp.n(format('select 1 from public.entries where id = %L', e2)) <> 1 then raise exception 'FAIL B should still read the expense B created'; end if;
  update public.entries set note = 'after leaving', updated_at = now() + interval '5 minutes' where id = e2::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B edited a shared expense after leaving'; end if;
  if not pg_temp.fails(format(shared_row, b, 5, gid, b, jsonb_build_object(b, 5)::text)) then raise exception 'FAIL B added a shared expense after leaving'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid, b, a)) then
    raise exception 'FAIL B recorded a settlement after leaving'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.entries where id = %L', e2)) <> 1 then raise exception 'FAIL A lost sight of the expense B created before leaving'; end if;
  -- nobody can pile a new debt on someone who has left, but an old expense naming them stays editable by its creator
  if not pg_temp.fails(format(shared_row, a, 100, gid, a, jsonb_build_object(a, 50, b, 50)::text)) then raise exception 'FAIL a new expense named a member who has left'; end if;
  if not pg_temp.fails(format(shared_row, a, 100, gid, b, jsonb_build_object(a, 100)::text)) then raise exception 'FAIL a member who has left was named as payer of a new expense'; end if;
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid, b, a)) then
    raise exception 'FAIL a settlement named a member who has left'; end if;
  update public.entries set note = 'still editable', updated_at = now() + interval '10 minutes' where id = e1::uuid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL A could not edit the note of an old expense that names a member who has left'; end if;
  if not pg_temp.fails(format($q$update public.entries set amount = 120, shares = %L::jsonb, updated_at = now() + interval '11 minutes' where id = %L$q$, jsonb_build_object(a, 60, b, 60)::text, e1)) then
    raise exception 'FAIL A changed an old expense so that it still names a member who has left'; end if;
  -- but its amount, people and deletion are frozen: they would silently change the balance of someone who cannot see the group
  if not pg_temp.fails(format($q$update public.entries set deleted_at = now(), updated_at = now() + interval '20 minutes' where id = %L$q$, e1)) then
    raise exception 'FAIL an expense naming a member who has left was deleted'; end if;
  if not pg_temp.fails(format($q$update public.entries set shares = %L::jsonb, updated_at = now() + interval '21 minutes' where id = %L$q$, jsonb_build_object(a, 100)::text, e1)) then
    raise exception 'FAIL the share of a member who has left was reassigned'; end if;
  if not pg_temp.fails(format($q$delete from public.entries where id = %L$q$, e1)) then
    raise exception 'FAIL an expense naming a member who has left was hard-deleted'; end if;
  raise notice 'PASS leaving needs a zero balance; the leaver loses the group but the old expenses stay for the others';

  -- rejoining with the current code works and restores access
  perform pg_temp.act_as(b);
  perform public.join_group(code, 'Ravi again');
  if pg_temp.n(format('select 1 from public.group_members where group_id = %L and left_at is null', gid)) <> 2 then raise exception 'FAIL B could not rejoin'; end if;
  if (select display_name from public.group_members where group_id = gid and user_id = b::uuid) <> 'Ravi again' then raise exception 'FAIL rejoin kept the old name'; end if;
  perform public.set_display_name(gid, 'Ravi');
  raise notice 'PASS a member can rejoin with the current code and rename themself';

  -- the only admin cannot walk away from a group that still has people in it
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$select public.leave_group(%L)$q$, gid)) then raise exception 'FAIL the only admin left a group with members'; end if;
  perform public.make_primary_admin(gid, b::uuid); -- the creator is the primary admin: hand the role over before leaving
  perform public.leave_group(gid);
  perform pg_temp.act_as(b);
  if (select role from public.group_members where group_id = gid and user_id = b::uuid) <> 'admin' then raise exception 'FAIL B is not admin'; end if;
  if pg_temp.n(format('select 1 from public.group_invites where group_id = %L', gid)) <> 1 then raise exception 'FAIL new admin B cannot read the invite'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.groups where id = %L', gid)) <> 0 then raise exception 'FAIL A still sees the group after leaving'; end if;
  raise notice 'PASS the last admin must hand over before leaving';

  -- =========================================================================
  -- 5. BEHAVIOUR: removing a member
  -- =========================================================================
  perform pg_temp.act_as(a);
  gid3 := public.create_group('Flat', 'family', 'Asha');
  select i.code into code2 from public.group_invites i where i.group_id = gid3;
  perform pg_temp.act_as(d);
  perform public.join_group(code2, 'Dev');
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (e4::uuid, a::uuid, '2026-11-09', 'Rent', 100, gid3, a::uuid, jsonb_build_object(a, 50, d, 50));
  if not pg_temp.fails(format($q$select public.remove_member(%L, %L)$q$, gid3, d)) then raise exception 'FAIL A removed D who owes money'; end if;
  if not pg_temp.fails(format($q$select public.remove_member(%L, %L)$q$, gid3, a)) then raise exception 'FAIL an admin removed themself with remove_member'; end if;
  insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (s3::uuid, gid3, d::uuid, a::uuid, 50, '2026-11-09');
  perform public.remove_member(gid3, d::uuid);
  perform pg_temp.act_as(d);
  if pg_temp.n('select 1 from public.group_members where group_id = ' || quote_literal(gid3)) <> 0 then raise exception 'FAIL D still sees group 3 after removal'; end if;
  if not pg_temp.fails(format($q$select public.join_group(%L, 'Dev')$q$, code2)) then raise exception 'FAIL D rejoined with the code known before removal'; end if;
  -- what involved the removed member is frozen too
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$update public.settlements set deleted_at = now(), updated_at = now() + interval '30 minutes' where id = %L$q$, s3)) then
    raise exception 'FAIL a settlement with a removed member was deleted'; end if;
  if not pg_temp.fails(format($q$delete from public.settlements where id = %L$q$, s3)) then
    raise exception 'FAIL a settlement with a removed member was hard-deleted'; end if;
  if not pg_temp.fails(format($q$update public.entries set deleted_at = now(), updated_at = now() + interval '30 minutes' where id = %L$q$, e4)) then
    raise exception 'FAIL an expense naming a removed member was deleted'; end if;
  update public.entries set note = 'just a note', updated_at = now() + interval '31 minutes' where id = e4::uuid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL the note of an expense naming a removed member could not be edited'; end if;
  raise notice 'PASS removing a member needs a zero balance and replaces the invite code; what involved them is frozen';

  -- =========================================================================
  -- 5b. BEHAVIOUR: group kinds (a couple is two people)
  -- =========================================================================
  declare
    gcouple uuid;
    gflat uuid;
    ccode text;
  begin
    perform pg_temp.act_as(a);
    gflat := public.create_group('Flat 4B', 'flatmates', 'Asha');
    if (select kind from public.groups where id = gflat) <> 'flatmates' then raise exception 'FAIL a flatmates group was not stored as flatmates'; end if;
    if not pg_temp.fails($q$select public.create_group('Party', 'party', 'Asha')$q$) then raise exception 'FAIL a group of an unknown kind was created'; end if;
    if not pg_temp.fails($q$update public.groups set kind = 'couple'$q$) then raise exception 'FAIL a member changed a group kind directly'; end if;

    gcouple := public.create_group('Us two', 'couple', 'Asha');
    select i.code into ccode from public.group_invites i where i.group_id = gcouple;
    perform pg_temp.act_as(b);
    perform public.join_group(ccode, 'Ravi');
    perform pg_temp.act_as(c);
    if not pg_temp.fails(format($q$select public.join_group(%L, 'Cee')$q$, ccode)) then raise exception 'FAIL a third person joined a couple'; end if;
    -- when one of the two leaves there is room again, and the room is for one person only
    perform pg_temp.act_as(b);
    perform public.leave_group(gcouple);
    perform pg_temp.act_as(a);
    ccode := public.reset_invite(gcouple);
    perform pg_temp.act_as(c);
    perform public.join_group(ccode, 'Cee');
    perform pg_temp.act_as(d);
    if not pg_temp.fails(format($q$select public.join_group(%L, 'Dev')$q$, ccode)) then raise exception 'FAIL a third person joined a couple after one left and another joined'; end if;
    raise notice 'PASS new kinds are accepted, unknown kinds refused, and a couple is two people';
  end;

  -- =========================================================================
  -- 5c. BEHAVIOUR: trips (dates, closing) and flatmates (the usual split)
  -- =========================================================================
  declare
    gt uuid;
    gf uuid;
    tcode text;
    fcode text;
  begin
    perform pg_temp.act_as(a);
    gt := public.create_group('Goa trip 2', 'trip', 'Asha');
    gf := public.create_group('Flat 9', 'flatmates', 'Asha');
    select i.code into tcode from public.group_invites i where i.group_id = gt;
    select i.code into fcode from public.group_invites i where i.group_id = gf;
    perform pg_temp.act_as(b);
    perform public.join_group(tcode, 'Ravi');
    perform public.join_group(fcode, 'Ravi');

    -- dates: admins only, trips only, in order
    if not pg_temp.fails(format($q$select public.set_trip_dates(%L, '2026-12-01', '2026-12-05')$q$, gt)) then raise exception 'FAIL a member who is not an admin set trip dates'; end if;
    perform pg_temp.act_as(a);
    perform public.set_trip_dates(gt, '2026-12-01', '2026-12-05');
    if (select starts_on from public.groups where id = gt) <> date '2026-12-01' or (select ends_on from public.groups where id = gt) <> date '2026-12-05' then raise exception 'FAIL the trip dates were not stored'; end if;
    if not pg_temp.fails(format($q$select public.set_trip_dates(%L, '2026-12-05', '2026-12-01')$q$, gt)) then raise exception 'FAIL a trip ended before it started'; end if;
    if not pg_temp.fails(format($q$select public.set_trip_dates(%L, '2026-12-01', '2026-12-05')$q$, gf)) then raise exception 'FAIL dates were set on a flatmates group'; end if;
    if not pg_temp.fails(format($q$select public.set_group_closed(%L, true)$q$, gf)) then raise exception 'FAIL a flatmates group was closed'; end if;
    if not pg_temp.fails($q$update public.groups set closed_at = now()$q$) then raise exception 'FAIL a member wrote a group directly'; end if;

    -- closing: admins only; then no new expense and no new person, but settling up still works; reopening undoes it
    perform pg_temp.act_as(b);
    if not pg_temp.fails(format($q$select public.set_group_closed(%L, true)$q$, gt)) then raise exception 'FAIL a member who is not an admin closed a trip'; end if;
    perform pg_temp.act_as(a);
    insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
      values (gen_random_uuid(), a::uuid, '2026-12-02', 'Hotel', 100, gt, a::uuid, jsonb_build_object(a, 50, b, 50));
    perform public.set_group_closed(gt, true);
    if (select closed_at from public.groups where id = gt) is null then raise exception 'FAIL the trip was not closed'; end if;
    if not pg_temp.fails(format(shared_row, a, 40, gt, a, jsonb_build_object(a, 20, b, 20)::text)) then raise exception 'FAIL an expense was added to a closed trip'; end if;
    insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date)
      values (gen_random_uuid(), gt, b::uuid, a::uuid, 50, '2026-12-05');
    perform pg_temp.act_as(c);
    if not pg_temp.fails(format($q$select public.join_group(%L, 'Cee')$q$, tcode)) then raise exception 'FAIL someone joined a closed trip'; end if;
    perform pg_temp.act_as(a);
    perform public.set_group_closed(gt, false);
    if (select closed_at from public.groups where id = gt) is not null then raise exception 'FAIL the trip was not reopened'; end if;
    insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
      values (gen_random_uuid(), a::uuid, '2026-12-03', 'Taxi', 40, gt, a::uuid, jsonb_build_object(a, 20, b, 20));
    raise notice 'PASS trips: dates, closing and reopening, and what a closed trip refuses';

    -- the flatmates' usual split: admins only, flatmates only, current members only, adding up to 100
    perform pg_temp.act_as(b);
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'equal')::text)) then raise exception 'FAIL a member who is not an admin set the usual split'; end if;
    perform pg_temp.act_as(a);
    perform public.set_usual_split(gf, jsonb_build_object('mode', 'equal'));
    perform public.set_usual_split(gf, jsonb_build_object('mode', 'percent', 'percent', jsonb_build_object(a, 60, b, 40)));
    if (select (usual_split -> 'percent' ->> a)::numeric from public.groups where id = gf) <> 60 then raise exception 'FAIL the usual split was not stored'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'percent', 'percent', jsonb_build_object(a, 50, b, 40))::text)) then raise exception 'FAIL percentages that add up to 90 were accepted'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'percent', 'percent', jsonb_build_object(a, 50, c, 50))::text)) then raise exception 'FAIL a percent was given to someone who is not in the group'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'percent', 'percent', jsonb_build_object(a, 150, b, -50))::text)) then raise exception 'FAIL percentages outside 0 to 100 were accepted'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'weird')::text)) then raise exception 'FAIL an unknown split mode was accepted'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gf, jsonb_build_object('mode', 'equal', 'x', 1)::text)) then raise exception 'FAIL an equal split with extra content was accepted'; end if;
    if not pg_temp.fails(format($q$select public.set_usual_split(%L, %L::jsonb)$q$, gt, jsonb_build_object('mode', 'equal')::text)) then raise exception 'FAIL a trip was given a usual split'; end if;
    perform public.set_usual_split(gf, null);
    if (select usual_split from public.groups where id = gf) is not null then raise exception 'FAIL the usual split was not cleared'; end if;
    raise notice 'PASS flatmates: the usual split is checked and only admins can set it';

    -- Simplify repayments (2.1): on by default, admins only, and the change is noted with who made it
    if (select simplify from public.groups where id = gf) is not true then raise exception 'FAIL a group does not simplify by default'; end if;
    perform pg_temp.act_as(b);
    if not pg_temp.fails(format($q$select public.set_group_simplify(%L, false)$q$, gf)) then raise exception 'FAIL a member who is not an admin changed Simplify repayments'; end if;
    perform pg_temp.act_as(null);
    if not pg_temp.fails(format($q$select public.set_group_simplify(%L, false)$q$, gf)) then raise exception 'FAIL an anonymous visitor changed Simplify repayments'; end if;
    perform pg_temp.act_as(a);
    if not pg_temp.fails(format($q$select public.set_group_simplify(%L, null)$q$, gf)) then raise exception 'FAIL Simplify repayments was set to null'; end if;
    perform public.set_group_simplify(gf, false);
    if (select simplify or simplify_by is distinct from a::uuid or simplify_at is null from public.groups where id = gf) then raise exception 'FAIL turning Simplify repayments off was not stored with who did it'; end if;
    perform pg_temp.act_as(b);
    if (select simplify from public.groups where id = gf) is not false then raise exception 'FAIL a member does not see the group no longer simplifies'; end if;
    if not pg_temp.fails(format($q$update public.groups set simplify = true where id = %L$q$, gf)) and (select simplify from public.groups where id = gf) then raise exception 'FAIL a member turned Simplify repayments on by writing the table'; end if;
    perform pg_temp.act_as(a);
    perform public.set_group_simplify(gf, true);
    if (select simplify from public.groups where id = gf) is not true then raise exception 'FAIL Simplify repayments could not be turned back on'; end if;
    raise notice 'PASS Simplify repayments: on by default, only admins change it, and who changed it is kept';
  end;

  -- coming back is as a plain member, even for a former admin; a group with no admin is taken over by the next joiner
  perform pg_temp.act_as(a);
  gid5 := public.create_group('Club', 'trip', 'Asha');
  select i.code into code2 from public.group_invites i where i.group_id = gid5;
  perform pg_temp.act_as(d);
  perform public.join_group(code2, 'Dev');
  perform pg_temp.act_as(a);
  perform public.make_admin(gid5, d::uuid);
  perform pg_temp.act_as(d);
  perform public.leave_group(gid5);
  perform public.join_group(code2, 'Dev back');
  if (select role from public.group_members where group_id = gid5 and user_id = d::uuid) <> 'member' then
    raise exception 'FAIL a former admin came back as admin'; end if;
  perform pg_temp.act_as(a);
  gid6 := public.create_group('Short-lived', 'trip', 'Asha');
  select i.code into code2 from public.group_invites i where i.group_id = gid6;
  perform public.leave_group(gid6);
  perform pg_temp.act_as(d);
  perform public.join_group(code2, 'Dev');
  if (select role from public.group_members where group_id = gid6 and user_id = d::uuid) <> 'admin' then
    raise exception 'FAIL the first joiner of a group with no admin did not become admin'; end if;
  raise notice 'PASS a returning member is a plain member; a group left without an admin is taken over by the next joiner';

  -- =========================================================================
  -- 6. LIMITS
  -- =========================================================================
  reset role;
  for i in 1..19 loop
    insert into auth.users (id) values (('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid);
  end loop;
  perform pg_temp.act_as(a);
  gid4 := public.create_group('Big group', 'trip', 'Asha');
  select i.code into code2 from public.group_invites i where i.group_id = gid4;
  for i in 1..19 loop
    perform pg_temp.act_as('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'));
    perform public.join_group(code2, 'Member ' || i);
  end loop;
  -- a member cannot record a payment between two OTHER people
  perform pg_temp.act_as('00000000-0000-4000-8000-000000000001');
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, '00000000-0000-4000-8000-000000000002', 5, '2026-11-09')$q$, gid4, a)) then
    raise exception 'FAIL a member recorded a settlement between two other people'; end if;
  -- nor an expense between two other people: the person recording it must have paid or must share in it
  perform pg_temp.act_as(u1);
  if not pg_temp.fails(format(shared_row, u1, 50, gid4, a, jsonb_build_object(u2, 50)::text)) then
    raise exception 'FAIL a member recorded an expense between two other people'; end if;
  perform pg_temp.act_as(u1);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (gen_random_uuid(), u1::uuid, '2026-11-09', 'Dinner', 50, gid4, u1::uuid, jsonb_build_object(u2, 50));
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (gen_random_uuid(), u1::uuid, '2026-11-09', 'Dinner', 50, gid4, a::uuid, jsonb_build_object(u1, 25, u2, 25));
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.join_group(%L, 'Cee')$q$, code2)) then raise exception 'FAIL a 21st person joined a group of 20'; end if;
  perform pg_temp.act_as(a);
  reset role;
  n := (select count(*) from public.groups where created_by = a::uuid);
  perform pg_temp.act_as(a);
  for i in (n + 1)..10 loop perform public.create_group('Extra ' || i, 'trip', 'Asha'); end loop;
  if not pg_temp.fails($q$select public.create_group('One too many', 'trip', 'Asha')$q$) then raise exception 'FAIL an 11th group was created'; end if;
  raise notice 'PASS a group holds at most 20 people; one person creates at most 10 groups';

  -- =========================================================================
  -- 6b. A STRANGER LEARNS NOTHING ABOUT WHO IS IN A GROUP, AND CANNOT FILL THE DATABASE
  -- =========================================================================
  perform pg_temp.act_as(c);
  m1 := pg_temp.errmsg(format(shared_row, c, 10, gid3, a, jsonb_build_object(c, 10)::text));       -- payer is a member
  m2 := pg_temp.errmsg(format(shared_row, c, 10, gid3, c, jsonb_build_object(c, 10)::text));       -- payer is not
  if m1 = '' or m1 <> m2 then raise exception 'FAIL a stranger can tell members from non-members by the error (% / %)', m1, m2; end if;
  m1 := pg_temp.errmsg(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid4, u1, u2));
  m2 := pg_temp.errmsg(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 5, '2026-11-09')$q$, gid4, c, u2));
  if m1 = '' or m1 <> m2 then raise exception 'FAIL a stranger can tell members from non-members through settlements (% / %)', m1, m2; end if;
  if not pg_temp.fails(format($q$insert into public.plan_blocks (owner_id, block, payload) values (%L, 'junk', '{}')$q$, c)) then
    raise exception 'FAIL an unknown plan block name was accepted'; end if;
  raise notice 'PASS a stranger cannot learn who is in a group, nor store unknown blocks';

  -- the eight known plan blocks, the categories, recurring, goals and cards blocks among them: accepted for the owner, bounded in size, private
  perform pg_temp.act_as(c);
  insert into public.plan_blocks (owner_id, block, payload)
    select c::uuid, pbn, '{"v":1,"items":{}}' from unnest(array['budget', 'due', 'networth', 'due_done', 'categories', 'recurring', 'goals', 'cards']) as plan_block_names(pbn);
  update public.plan_blocks set payload = '{"v":1,"items":{"gym":{"n":"Gym","g":"Spending","b":0,"x":0,"t":"2026-11-10T10:00:00Z"}}}' where block = 'categories';
  if (select payload->'items'->'gym'->>'n' from public.plan_blocks where block = 'categories') is distinct from 'Gym' then
    raise exception 'FAIL the owner could not change the categories block'; end if;
  if pg_temp.n('select 1 from public.plan_blocks') <> 8 then raise exception 'FAIL an account should hold exactly the eight known blocks'; end if;
  if not pg_temp.fails(format($q$update public.plan_blocks set payload = jsonb_build_object('pad', repeat('x', 300000)) where owner_id = %L and block = 'categories'$q$, c)) then
    raise exception 'FAIL an oversized categories block was accepted'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format($q$select 1 from public.plan_blocks where owner_id = %L$q$, c)) <> 0 then raise exception 'FAIL another account can read the categories block'; end if;
  if not pg_temp.fails(format($q$insert into public.plan_blocks (owner_id, block, payload) values (%L, 'categories', '{}')$q$, c)) then
    raise exception 'FAIL another account could write the categories block'; end if;
  execute format($q$update public.plan_blocks set payload = '{"hacked":true}' where owner_id = %L$q$, c); -- the row is invisible to this account: nothing changes
  perform pg_temp.act_as(c);
  if (select payload->'items'->'gym'->>'n' from public.plan_blocks where block = 'categories') is distinct from 'Gym' then
    raise exception 'FAIL another account changed the categories block'; end if;
  raise notice 'PASS the categories block is stored like the other plan blocks: own row only, bounded, private';

  -- row caps (the cap triggers are switched off only while the bulk rows are loaded, then back on)
  reset role;
  perform set_config('request.jwt.claims', '', true); -- act as the database owner (no signed-in user) while loading bulk rows
  insert into auth.users (id) values (xx::uuid);
  alter table public.entries disable trigger entries_cap;
  insert into public.entries (id, owner_id, entry_date, category, amount)
    select ('90000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, xx::uuid, '2026-11-09', 'Bulk', 1 from generate_series(1, 20000) g;
  alter table public.entries enable trigger entries_cap;
  perform pg_temp.act_as(xx);
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount) values (gen_random_uuid(), %L, '2026-11-09', 'One more', 1)$q$, xx)) then
    raise exception 'FAIL the 20,001st entry of one account was accepted'; end if;
  insert into public.entries (id, owner_id, entry_date, category, amount, note, updated_at)
    values ('90000000-0000-4000-8000-000000000001', xx::uuid, '2026-11-09', 'Bulk', 1, 'still editable', now() + interval '1 hour')
    on conflict (id) do update set note = excluded.note, updated_at = excluded.updated_at;
  if (select note from public.entries where id = '90000000-0000-4000-8000-000000000001') <> 'still editable' then
    raise exception 'FAIL an account at its cap could not edit an existing entry'; end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  alter table public.settlements disable trigger settlements_cap;
  insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date, created_by)
    select ('91000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, gid4, u1::uuid, a::uuid, 1, '2026-11-09', a::uuid from generate_series(1, 2000) g;
  alter table public.settlements enable trigger settlements_cap;
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$insert into public.settlements (id, group_id, from_user, to_user, amount, settle_date) values (gen_random_uuid(), %L, %L, %L, 1, '2026-11-09')$q$, gid4, u1, a)) then
    raise exception 'FAIL the 2,001st settlement of one account was accepted'; end if;
  raise notice 'PASS one account cannot store more than 20,000 entries or 2,000 settlements';

  -- =========================================================================
  -- 7. ANONYMOUS AND TOKEN-WITHOUT-USER
  -- =========================================================================
  perform pg_temp.act_as(null);
  foreach tbl in array array['groups', 'group_members', 'group_invites', 'settlements'] loop
    if not pg_temp.fails('select 1 from public.' || tbl) then raise exception 'FAIL anon could select %', tbl; end if;
  end loop;
  if not pg_temp.fails($q$select public.create_group('anon', 'trip', 'x')$q$) then raise exception 'FAIL anon created a group'; end if;
  if not pg_temp.fails(format($q$select public.join_group(%L, 'x')$q$, code)) then raise exception 'FAIL anon joined a group'; end if;
  if not pg_temp.fails($q$select public.is_group_member('00000000-0000-4000-8000-000000000001')$q$) then raise exception 'FAIL anon ran a helper function'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if not pg_temp.fails($q$select public.create_group('ghost', 'trip', 'x')$q$) then raise exception 'FAIL a token without a user id created a group'; end if;
  if pg_temp.n('select 1 from public.groups') <> 0 or pg_temp.n('select 1 from public.entries') <> 0 then raise exception 'FAIL a token without a user id can read group data'; end if;
  raise notice 'PASS anonymous visitors and user-less tokens get nothing';

end $$;

-- =====================================================================================
-- Release 3: receipt photos (table, private Storage bucket), edit history, "my share" link
-- Cast: "a" (owner, group admin; user D above), B (group member), C (stranger), plus X and Y for the storage caps.
-- =====================================================================================
reset role;
select set_config('request.jwt.claims', '', true);
insert into auth.users (id) values
  ('eeee0001-eeee-4eee-8eee-eeeeeeee0001'),
  ('eeee0002-eeee-4eee-8eee-eeeeeeee0002');
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true) on conflict do nothing;

do $$
declare
  a constant text := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; -- the owner here is D (A already made its 10 groups in the tests above)
  b constant text := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  c constant text := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  x constant text := 'eeee0001-eeee-4eee-8eee-eeeeeeee0001';
  y constant text := 'eeee0002-eeee-4eee-8eee-eeeeeeee0002';
  ep  constant text := '40000000-0000-4000-8000-000000000001';  -- A private payment
  es  constant text := '40000000-0000-4000-8000-000000000002';  -- A shared expense (A + B)
  eb  constant text := '40000000-0000-4000-8000-000000000003';  -- B private payment
  es2 constant text := '40000000-0000-4000-8000-000000000004';  -- A shared expense that is made private later
  es3 constant text := '40000000-0000-4000-8000-000000000005';  -- A shared expense edited many times
  es4 constant text := '40000000-0000-4000-8000-00000000000a';  -- expense in a group of one
  ex  constant text := '40000000-0000-4000-8000-000000000006';  -- X's payment (all of X's bulk receipts hang on it)
  ey  constant text := '40000000-0000-4000-8000-000000000007';
  ex2 constant text := '40000000-0000-4000-8000-000000000008';  -- fresh payments for the cap checks (the bulk photos hang on ex and ey)
  ey2 constant text := '40000000-0000-4000-8000-000000000009';
  r1  constant text := '50000000-0000-4000-8000-000000000001';
  r2  constant text := '50000000-0000-4000-8000-000000000002';
  r3  constant text := '50000000-0000-4000-8000-000000000003';
  r4  constant text := '50000000-0000-4000-8000-000000000004';
  r5  constant text := '50000000-0000-4000-8000-000000000005';
  r6  constant text := '50000000-0000-4000-8000-000000000006';
  rb  constant text := '50000000-0000-4000-8000-000000000007';
  gid uuid; code text; gsolo uuid; csolo text;
  n bigint; tbl text; fn text; pol record; i int; bump int := 0;
  m text;
  rcpt constant text := $q$insert into public.receipts (id, entry_id, owner_id, path, bytes) values (%L, %L, %L, %L, %s)$q$;
  objins constant text := $q$insert into storage.objects (bucket_id, name) values (%L, %L)$q$;
begin
  -- =========================================================================
  -- 1. STRUCTURE
  -- =========================================================================
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'receipts') <> 3
     or (select count(distinct cmd) from pg_policies where schemaname = 'public' and tablename = 'receipts' and cmd in ('SELECT', 'INSERT', 'UPDATE')) <> 3 then
    raise exception 'FAIL receipts must have exactly a select, an insert and an update policy (a photo is never hard-deleted by a user)'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'entry_history') <> 1
     or (select cmd from pg_policies where schemaname = 'public' and tablename = 'entry_history') <> 'SELECT' then
    raise exception 'FAIL entry_history must have exactly one policy, for SELECT'; end if;
  for pol in select * from pg_policies where schemaname = 'public' and tablename in ('receipts', 'entry_history') loop
    if pol.roles::text <> '{authenticated}' or pol.permissive <> 'PERMISSIVE' then
      raise exception 'FAIL policy % must be permissive and for role authenticated only', pol.policyname; end if;
  end loop;
  if (select with_check from pg_policies where tablename = 'receipts' and cmd = 'INSERT') not like '%owner_id%'
     or (select with_check from pg_policies where tablename = 'receipts' and cmd = 'INSERT') not like '%can_edit_entry%' then
    raise exception 'FAIL receipts_insert must tie the row to its owner and to a payment they may edit'; end if;
  if (select qual from pg_policies where tablename = 'receipts' and cmd = 'SELECT') not like '%can_view_entry%' then
    raise exception 'FAIL receipts_select must share photos only through can_view_entry'; end if;
  if (select qual from pg_policies where tablename = 'receipts' and cmd = 'UPDATE') not like '%owner_id%' then
    raise exception 'FAIL receipts_update must be limited to the owner'; end if;
  if (select qual from pg_policies where tablename = 'entry_history') not like '%is_group_member%' then
    raise exception 'FAIL entry_history must be readable only by group members'; end if;
  foreach tbl in array array['public.receipts', 'public.entry_history'] loop
    if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = tbl::regclass) then raise exception 'FAIL row-level security is not enabled and forced on %', tbl; end if;
    if has_table_privilege('anon', tbl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'FAIL role anon holds a privilege on %', tbl; end if;
    if has_table_privilege('authenticated', tbl, 'DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'FAIL role authenticated can delete from or truncate %', tbl; end if;
  end loop;
  if has_table_privilege('authenticated', 'public.entry_history', 'INSERT,UPDATE') then raise exception 'FAIL users can write the edit history directly'; end if;
  if not (has_table_privilege('authenticated', 'public.receipts', 'SELECT') and has_table_privilege('authenticated', 'public.receipts', 'INSERT') and has_table_privilege('authenticated', 'public.receipts', 'UPDATE')) then
    raise exception 'FAIL authenticated is missing select/insert/update on receipts'; end if;
  raise notice 'PASS receipts and edit history: row-level security forced, anon locked out, history read-only, photos never hard-deleted';

  foreach fn in array array['can_view_entry(uuid)', 'can_edit_entry(uuid)', 'receipt_slot_open(text)', 'can_read_receipt(text)', 'enforce_receipt_rules()', 'keep_receipt_fixed()', 'delete_receipts_with_entry()', 'log_entry_history()', 'keep_unpurged_receipts()', 'group_has_company(uuid)'] loop
    if has_function_privilege('anon', ('public.' || fn)::regprocedure, 'EXECUTE') or has_function_privilege('public', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL anon or public can execute %', fn; end if;
    if not (select exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = ('public.' || fn)::regprocedure and cfg like 'search_path=%')) then
      raise exception 'FAIL % does not pin its search_path', fn; end if;
  end loop;
  foreach fn in array array['enforce_receipt_rules()', 'keep_receipt_fixed()', 'delete_receipts_with_entry()', 'log_entry_history()', 'keep_unpurged_receipts()', 'group_has_company(uuid)'] loop
    if has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then raise exception 'FAIL authenticated can execute the internal function %', fn; end if;
  end loop;
  foreach fn in array array['can_view_entry(uuid)', 'can_edit_entry(uuid)', 'receipt_slot_open(text)', 'can_read_receipt(text)'] loop
    if not has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then raise exception 'FAIL authenticated cannot execute % (the rules need it)', fn; end if;
  end loop;
  foreach fn in array array['can_view_entry(uuid)', 'can_edit_entry(uuid)', 'receipt_slot_open(text)', 'can_read_receipt(text)', 'enforce_receipt_rules()', 'keep_receipt_fixed()', 'delete_receipts_with_entry()', 'log_entry_history()'] loop
    if not (select prosecdef from pg_proc where oid = ('public.' || fn)::regprocedure) then raise exception 'FAIL % must be security definer', fn; end if;
  end loop;
  raise notice 'PASS receipt and history functions: not callable by anon, search_path pinned, internal ones hidden from users';

  if (select count(*) from pg_trigger where not tgisinternal and tgname in
        ('receipts_rules', 'receipts_fixed', 'receipts_keep_latest_edit', 'receipts_touch_synced_at', 'entries_delete_receipts', 'entries_history', 'entries_keep_receipts')) <> 7 then
    raise exception 'FAIL receipt or history triggers are missing'; end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'receipts_objects_%') <> 3 then
    raise exception 'FAIL the three receipts storage policies are missing'; end if;
  for pol in select * from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'receipts_objects_%' loop
    if pol.roles::text <> '{authenticated}' or position('receipts' in coalesce(pol.qual, '') || coalesce(pol.with_check, '')) = 0 then
      raise exception 'FAIL storage policy % must be for authenticated and limited to the receipts bucket', pol.policyname; end if;
  end loop;
  if not exists (select 1 from storage.buckets where id = 'receipts' and public = false and file_size_limit = 1048576 and allowed_mime_types = array['image/jpeg']) then
    raise exception 'FAIL the receipts bucket must be private, 1 MB per file, JPEG only'; end if;
  raise notice 'PASS receipts bucket is private, 1 MB per file, JPEG only, with exactly three storage policies';

  -- =========================================================================
  -- 2. SETUP: A, B and a group
  -- =========================================================================
  perform pg_temp.act_as(a);
  gid := public.create_group('Home', 'family', 'Asha');
  select i.code into code from public.group_invites i where i.group_id = gid;
  perform pg_temp.act_as(b);
  perform public.join_group(code, 'Ravi');
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount) values (ep::uuid, a::uuid, '2026-11-09', 'Rent', 9000);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (es::uuid, a::uuid, '2026-11-09', 'Dinner', 100, gid, a::uuid, jsonb_build_object(a, 50, b, 50));
  perform pg_temp.act_as(b);
  insert into public.entries (id, owner_id, entry_date, category, amount) values (eb::uuid, b::uuid, '2026-11-09', 'Groceries', 50);

  -- =========================================================================
  -- 3. RECEIPT ROWS
  -- =========================================================================
  perform pg_temp.act_as(a);
  execute format(rcpt, r1, ep, a, a || '/' || r1 || '.jpg', 200000);
  if not pg_temp.fails(format(rcpt, r2, ep, a, b || '/' || r2 || '.jpg', 1000)) then raise exception 'FAIL a path in another user folder was accepted'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, a, a || '/' || r1 || '.jpg', 1000)) then raise exception 'FAIL a path that is not <owner>/<id>.jpg was accepted'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, a, a || '/' || r2 || '.png', 1000)) then raise exception 'FAIL a non-jpg path was accepted'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, a, a || '/' || r2 || '.jpg', 0)) then raise exception 'FAIL a zero-byte photo was accepted'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, a, a || '/' || r2 || '.jpg', 1048577)) then raise exception 'FAIL a photo over 1 MB was accepted'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, b, b || '/' || r2 || '.jpg', 1000)) then raise exception 'FAIL A declared a photo owned by B'; end if;
  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.receipts') <> 0 then raise exception 'FAIL B can see a receipt of A private payment'; end if;
  if not pg_temp.fails(format(rcpt, r2, ep, b, b || '/' || r2 || '.jpg', 1000)) then raise exception 'FAIL B attached a photo to A payment'; end if;
  execute format(rcpt, rb, eb, b, b || '/' || rb || '.jpg', 1000);
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format(rcpt, r2, ep, c, c || '/' || r2 || '.jpg', 1000)) then raise exception 'FAIL a stranger attached a photo to A payment'; end if;
  raise notice 'PASS a photo row must sit at <owner>/<id>.jpg, be 1 byte to 1 MB, and belong to a payment the owner may edit';

  -- at most 3 per payment; re-sending a row is not refused
  perform pg_temp.act_as(a);
  execute format(rcpt, r2, ep, a, a || '/' || r2 || '.jpg', 1000);
  execute format(rcpt, r3, ep, a, a || '/' || r3 || '.jpg', 1000);
  if not pg_temp.fails(format(rcpt, r4, ep, a, a || '/' || r4 || '.jpg', 1000)) then raise exception 'FAIL a 4th photo on one payment was accepted'; end if;
  insert into public.receipts (id, entry_id, owner_id, path, bytes) values (r3::uuid, ep::uuid, a::uuid, a || '/' || r3 || '.jpg', 1000)
    on conflict (id) do update set updated_at = excluded.updated_at;
  update public.receipts set deleted_at = now(), updated_at = now() + interval '1 minute' where id = r3::uuid;
  execute format(rcpt, r4, ep, a, a || '/' || r4 || '.jpg', 1000); -- a deleted photo frees the slot
  raise notice 'PASS at most 3 live photos on a payment; deleting one frees a slot';

  -- shared expense: photos are visible to the group, editable by the owner only
  execute format(rcpt, r5, es, a, a || '/' || r5 || '.jpg', 50000);
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.receipts where id = %L', r5)) <> 1 then raise exception 'FAIL group member B cannot see a photo on a shared expense'; end if;
  if pg_temp.n(format('select 1 from public.receipts where id = %L', r1)) <> 0 then raise exception 'FAIL B sees a photo on A private payment'; end if;
  update public.receipts set deleted_at = now(), updated_at = now() + interval '5 minutes' where id = r5::uuid;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B deleted A photo'; end if;
  if not pg_temp.fails(format(rcpt, r6, es, b, b || '/' || r6 || '.jpg', 1000)) then raise exception 'FAIL B attached a photo to A shared expense'; end if;
  perform pg_temp.act_as(c);
  if pg_temp.n('select 1 from public.receipts') <> 0 then raise exception 'FAIL stranger C sees receipts'; end if;
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$update public.receipts set bytes = 1 where id = %L$q$, r5)) then raise exception 'FAIL a photo size was changed after the fact'; end if;
  if not pg_temp.fails(format($q$update public.receipts set entry_id = %L where id = %L$q$, ep, r5)) then raise exception 'FAIL a photo was moved to another payment'; end if;
  if not pg_temp.fails(format($q$update public.receipts set path = %L where id = %L$q$, a || '/other.jpg', r5)) then raise exception 'FAIL a photo path was changed'; end if;
  update public.receipts set uploaded_at = now(), updated_at = now() + interval '2 minutes' where id = r5::uuid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL the owner could not mark a photo uploaded'; end if;
  raise notice 'PASS the group sees photos on shared expenses, only the owner changes them, and what a photo is cannot be rewritten';

  -- =========================================================================
  -- 4. THE STORAGE BUCKET
  -- =========================================================================
  perform pg_temp.act_as(a);
  execute format(objins, 'receipts', a || '/' || r1 || '.jpg');
  if not pg_temp.fails(format(objins, 'receipts', a || '/undeclared.jpg')) then raise exception 'FAIL a file without a declared photo row was accepted'; end if;
  if not pg_temp.fails(format(objins, 'receipts', b || '/' || rb || '.jpg')) then raise exception 'FAIL A uploaded into B folder'; end if;
  if not pg_temp.fails(format(objins, 'avatars', a || '/' || r1 || '.jpg')) then raise exception 'FAIL the receipts rules opened up another bucket'; end if;
  perform pg_temp.act_as(b);
  execute format(objins, 'receipts', b || '/' || rb || '.jpg');
  if not pg_temp.fails(format(objins, 'receipts', a || '/' || r2 || '.jpg')) then raise exception 'FAIL B uploaded into A folder'; end if;
  if pg_temp.n(format('select 1 from storage.objects where name = %L', a || '/' || r1 || '.jpg')) <> 0 then raise exception 'FAIL B can read A file for a private payment'; end if;
  perform pg_temp.act_as(a);
  execute format(objins, 'receipts', a || '/' || r5 || '.jpg');
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from storage.objects where name = %L', a || '/' || r5 || '.jpg')) <> 1 then raise exception 'FAIL group member B cannot read the file of a shared expense'; end if;
  perform pg_temp.act_as(c);
  if pg_temp.n('select 1 from storage.objects') <> 0 then raise exception 'FAIL stranger C can read receipt files'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from storage.objects where name = %L', b || '/' || rb || '.jpg')) <> 0 then raise exception 'FAIL A can read the file of B private payment'; end if;
  perform pg_temp.act_as(b);
  n := pg_temp.storage_delete(a || '/' || r5 || '.jpg');
  if n <> 0 then raise exception 'FAIL B deleted A file'; end if;
  update storage.objects set name = b || '/stolen.jpg' where name = a || '/' || r5 || '.jpg';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B renamed A file'; end if;
  raise notice 'PASS storage: upload only into your own folder for a declared photo; read only your own or the group''s; remove only your own';

  -- a shared expense made private again hides its photos from the group
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (es2::uuid, a::uuid, '2026-11-09', 'Taxi', 40, gid, a::uuid, jsonb_build_object(a, 20, b, 20));
  execute format(rcpt, r6, es2, a, a || '/' || r6 || '.jpg', 1000);
  execute format(objins, 'receipts', a || '/' || r6 || '.jpg');
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.receipts where id = %L', r6)) <> 1 or pg_temp.n(format('select 1 from storage.objects where name = %L', a || '/' || r6 || '.jpg')) <> 1 then
    raise exception 'FAIL B should see the photo while the expense is shared'; end if;
  perform pg_temp.act_as(a);
  update public.entries set group_id = null, paid_by = null, shares = null, updated_at = now() + interval '10 minutes' where id = es2::uuid;
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.receipts where id = %L', r6)) <> 0 or pg_temp.n(format('select 1 from storage.objects where name = %L', a || '/' || r6 || '.jpg')) <> 0 then
    raise exception 'FAIL B still sees the photo of an expense that is private again'; end if;
  raise notice 'PASS making a shared expense private hides its photos from the group at once';

  -- deleting a payment deletes its photos, and they stop being readable
  perform pg_temp.act_as(a);
  update public.entries set deleted_at = now(), updated_at = now() + interval '11 minutes' where id = es::uuid;
  if (select deleted_at from public.receipts where id = r5::uuid) is null then raise exception 'FAIL deleting a payment did not delete its photo'; end if;
  perform pg_temp.act_as(b);
  -- the row stays visible, marked deleted, so every phone learns to drop the photo; the file itself is no longer readable
  if (select deleted_at from public.receipts where id = r5::uuid) is null or pg_temp.n(format('select 1 from storage.objects where name = %L', a || '/' || r5 || '.jpg')) <> 0 then
    raise exception 'FAIL B can still read the photo of a deleted payment'; end if;
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$update public.receipts set purged_at = now(), updated_at = now() + interval '12 minutes' where id = %L$q$, r5)) then
    raise exception 'FAIL a photo was marked purged while its file is still in storage (that would free quota without freeing space)'; end if;
  n := pg_temp.storage_delete(a || '/' || r5 || '.jpg');
  if n <> 1 then raise exception 'FAIL the owner could not remove the file of a deleted photo'; end if;
  update public.receipts set purged_at = now(), updated_at = now() + interval '12 minutes' where id = r5::uuid;
  if not pg_temp.fails(format(objins, 'receipts', a || '/' || r5 || '.jpg')) then raise exception 'FAIL a file was re-uploaded for a deleted photo'; end if;
  raise notice 'PASS deleting a payment deletes its photos; the owner removes the files; nobody can upload to a deleted photo';

  -- =========================================================================
  -- 5. ACCOUNT CAP, AND NO WAY AROUND IT
  -- The cap is on the NUMBER of photos (300): the database cannot see real file sizes, only what the phone declares.
  -- =========================================================================
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into public.entries (id, owner_id, entry_date, category, amount)
    values (ex::uuid, x::uuid, '2026-11-09', 'Bulk', 1), (ex2::uuid, x::uuid, '2026-11-09', 'Fresh', 1);
  alter table public.receipts disable trigger receipts_rules;
  insert into public.receipts (id, entry_id, owner_id, path, bytes)
    select ('60000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ex::uuid, x::uuid, x || '/60000000-0000-4000-8000-' || lpad(g::text, 12, '0') || '.jpg', 1
      from generate_series(1, 300) g;   -- declared as 1 byte each: lying about the size gains nothing
  alter table public.receipts enable trigger receipts_rules;
  perform pg_temp.act_as(x);
  if not pg_temp.fails(format(rcpt, '80000000-0000-4000-8000-000000000001', ex2, x, x || '/80000000-0000-4000-8000-000000000001.jpg', 1)) then
    raise exception 'FAIL an account with 300 photos could add another (declaring 1 byte each must not help)'; end if;
  update public.receipts set purged_at = now(), updated_at = now() + interval '1 minute' where id = '60000000-0000-4000-8000-000000000001';
  execute format(rcpt, '80000000-0000-4000-8000-000000000001', ex2, x, x || '/80000000-0000-4000-8000-000000000001.jpg', 1);
  raise notice 'PASS one account cannot hold more than 300 photos, whatever size it declares; removing a file frees room';

  -- a payment cannot be hard-deleted while its photos' files may still be in storage (that would orphan the files and free the quota)
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount) values (ey::uuid, a::uuid, '2026-11-09', 'Doomed', 10);
  execute format(rcpt, '80000000-0000-4000-8000-0000000000a1', ey, a, a || '/80000000-0000-4000-8000-0000000000a1.jpg', 1000);
  execute format(objins, 'receipts', a || '/80000000-0000-4000-8000-0000000000a1.jpg');
  if not pg_temp.fails(format($q$delete from public.entries where id = %L$q$, ey)) then
    raise exception 'FAIL a payment with a photo in storage was hard-deleted'; end if;
  if pg_temp.n(format('select 1 from public.receipts where entry_id = %L', ey)) <> 1 then raise exception 'FAIL the photo row vanished'; end if;
  update public.receipts set deleted_at = now(), updated_at = now() + interval '40 minutes' where id = '80000000-0000-4000-8000-0000000000a1';
  if not pg_temp.fails(format($q$delete from public.entries where id = %L$q$, ey)) then
    raise exception 'FAIL a payment whose photo is deleted but whose file is still stored was hard-deleted'; end if;
  perform pg_temp.storage_delete(a || '/80000000-0000-4000-8000-0000000000a1.jpg');
  update public.receipts set purged_at = now(), updated_at = now() + interval '41 minutes' where id = '80000000-0000-4000-8000-0000000000a1';
  delete from public.entries where id = ey::uuid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL the payment could not be deleted once its files were removed'; end if;
  if pg_temp.n(format('select 1 from public.receipts where entry_id = %L', ey)) <> 0 then raise exception 'FAIL purged photo rows should go with the payment'; end if;
  raise notice 'PASS a payment can be hard-deleted only after its photos'' files are removed (no orphaned files, no quota reset)';

  -- =========================================================================
  -- 6. EDIT HISTORY OF SHARED EXPENSES
  -- =========================================================================
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L and kind = %L', es, 'created')) <> 1 then raise exception 'FAIL the creation of a shared expense is not in its history'; end if;
  perform pg_temp.act_as(a);
  update public.entries set amount = 120, shares = jsonb_build_object(a, 60, b, 60), note = 'with tip', updated_at = now() + interval '20 minutes' where id = es3::uuid; -- es3 does not exist yet: touches nothing
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (es3::uuid, a::uuid, '2026-11-09', 'Lunch', 100, gid, a::uuid, jsonb_build_object(a, 50, b, 50));
  update public.entries set amount = 120, shares = jsonb_build_object(a, 60, b, 60), updated_at = now() + interval '21 minutes' where id = es3::uuid;
  update public.entries set exported_at = now(), updated_at = now() + interval '22 minutes' where id = es3::uuid; -- not something to show the group
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es3)) <> 2 then raise exception 'FAIL expected 2 history rows (created, edited), found %', pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es3)); end if;
  if (select (changes #>> '{amount,from}')::numeric from public.entry_history where entry_id = es3::uuid and kind = 'edited') <> 100
     or (select (changes #>> '{amount,to}')::numeric from public.entry_history where entry_id = es3::uuid and kind = 'edited') <> 120 then
    raise exception 'FAIL the history does not say the amount went from 100 to 120'; end if;
  if (select changed_by from public.entry_history where entry_id = es3::uuid and kind = 'edited') <> a::uuid then raise exception 'FAIL the history names the wrong person'; end if;
  perform pg_temp.act_as(c);
  if pg_temp.n('select 1 from public.entry_history') <> 0 then raise exception 'FAIL stranger C can read the edit history'; end if;
  perform pg_temp.act_as(b);
  if not pg_temp.fails(format($q$insert into public.entry_history (entry_id, group_id, changed_by, kind, changes) values (%L, %L, %L, 'edited', '{}')$q$, es3, gid, b)) then raise exception 'FAIL a member wrote history directly'; end if;
  if not pg_temp.fails($q$update public.entry_history set kind = 'created'$q$) then raise exception 'FAIL a member rewrote history'; end if;
  if not pg_temp.fails($q$delete from public.entry_history$q$) then raise exception 'FAIL a member erased history'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', ep)) <> 0 then raise exception 'FAIL a private payment has history'; end if;
  raise notice 'PASS shared expenses keep a history the group can read and nobody can write; exported marks are not history';

  -- a group of one keeps no history (nobody else could read it, and it would only pile up rows); it starts with company
  perform pg_temp.act_as(c);
  gsolo := public.create_group('Just me', 'trip', 'Cee');
  select i.code into csolo from public.group_invites i where i.group_id = gsolo;
  insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares)
    values (es4::uuid, c::uuid, '2026-11-09', 'Solo', 10, gsolo, c::uuid, jsonb_build_object(c, 10));
  for i in 1..5 loop
    update public.entries set note = 'solo ' || i, updated_at = now() + make_interval(mins => 50 + i) where id = es4::uuid;
  end loop;
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es4)) <> 0 then raise exception 'FAIL a group of one kept history rows'; end if;
  perform pg_temp.act_as(b);
  perform public.join_group(csolo, 'Ravi');
  perform pg_temp.act_as(c);
  update public.entries set note = 'now with company', updated_at = now() + interval '60 minutes' where id = es4::uuid;
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es4)) <> 1 then raise exception 'FAIL history did not start once a second person joined'; end if;
  raise notice 'PASS a group of one keeps no history; it starts once someone else is in the group';

  -- made private: the group learns only that it moved out, never the values
  perform pg_temp.act_as(b);
  if (select changes from public.entry_history where entry_id = es2::uuid and kind = 'moved') is null then raise exception 'FAIL moving an expense out of the group left no trace'; end if;
  if (select count(*) from public.entry_history h, jsonb_object_keys(h.changes) k where h.entry_id = es2::uuid and h.kind = 'moved' and k <> 'group_id') <> 0 then
    raise exception 'FAIL the history of a private-again expense carries its values'; end if;
  perform pg_temp.act_as(a);
  update public.entries set amount = 41, shares = null, group_id = null, paid_by = null, updated_at = now() + interval '30 minutes' where id = es2::uuid;
  perform pg_temp.act_as(b);
  if pg_temp.n(format($q$select 1 from public.entry_history h where h.entry_id = %L and h.kind <> 'created' and (jsonb_exists(h.changes, 'amount') or jsonb_exists(h.changes, 'shares'))$q$, es2)) <> 0
     or pg_temp.n(format('select 1 from public.entry_history h where h.entry_id = %L', es2)) <> 2 then
    raise exception 'FAIL a later private edit leaked into the group history (or the history of es2 is not just created + moved)'; end if;
  -- deleting is recorded; history is capped at 100 per expense
  perform pg_temp.act_as(a);
  update public.entries set deleted_at = now(), updated_at = now() + interval '31 minutes' where id = es3::uuid;
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L and kind = %L', es3, 'deleted')) <> 1 then raise exception 'FAIL deleting a shared expense is not in its history'; end if;
  perform pg_temp.act_as(a);
  for i in 1..105 loop
    update public.entries set note = 'edit ' || i, updated_at = now() + make_interval(mins => 40 + i) where id = es::uuid;
  end loop;
  perform pg_temp.act_as(b);
  if pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es)) <> 100 then raise exception 'FAIL history should be capped at 100 rows, found %', pg_temp.n(format('select 1 from public.entry_history where entry_id = %L', es)); end if;
  raise notice 'PASS a private-again expense leaves no values in the group history; deletes are recorded; history keeps the latest 100';

  -- =========================================================================
  -- 7. "MY SHARE" LINK, ANONYMOUS
  -- =========================================================================
  perform pg_temp.act_as(b);
  insert into public.entries (id, owner_id, entry_date, category, amount, share_of) values (gen_random_uuid(), b::uuid, '2026-11-09', 'Dinner', 50, es3::uuid);
  if (select count(*) from public.entries where owner_id = b::uuid and share_of = es3::uuid) <> 1 then raise exception 'FAIL the my-share link was not stored'; end if;
  perform pg_temp.act_as(a);
  if pg_temp.n(format('select 1 from public.entries where share_of = %L', es3)) <> 0 then raise exception 'FAIL B private my-share payment is visible to A'; end if;
  perform pg_temp.act_as(null);
  foreach tbl in array array['receipts', 'entry_history'] loop
    if not pg_temp.fails('select 1 from public.' || tbl) then raise exception 'FAIL anon could select %', tbl; end if;
  end loop;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if pg_temp.n('select 1 from public.receipts') <> 0 or pg_temp.n('select 1 from public.entry_history') <> 0 or pg_temp.n('select 1 from storage.objects') <> 0 then
    raise exception 'FAIL a token without a user id can read receipts, history or files'; end if;
  raise notice 'PASS the my-share link stays private; anonymous visitors and user-less tokens get nothing';

  -- =========================================================================
  -- 8. PROFILES: OWN ROW ONLY, INDIAN NUMBERS ONLY, THE EMAIL COMES FROM THE ACCOUNT, LATEST CHANGE WINS
  -- =========================================================================
  reset role;
  update auth.users set email = 'a@example.com' where id = a::uuid;
  perform pg_temp.act_as(a);
  insert into public.profiles (user_id, name, email, whatsapp, updated_at) values (a::uuid, 'Raj', 'spoofed@example.com', '+919876543210', '2026-11-11T10:00:00Z');
  if (select email from public.profiles where user_id = a::uuid) <> 'a@example.com' then raise exception 'FAIL the profile email is not the account email'; end if;
  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.profiles') <> 0 then raise exception 'FAIL B can read A profile'; end if;
  if not pg_temp.fails(format('insert into public.profiles (user_id, name) values (%L, %L)', a, 'x')) then raise exception 'FAIL B could write a profile row for A'; end if;
  declare changed bigint;
  begin
    update public.profiles set name = 'hacked' where user_id = a::uuid;
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'FAIL B could change A profile'; end if;
  end;
  insert into public.profiles (user_id, name) values (b::uuid, 'Bee');
  if (select count(*) from public.profiles) <> 1 then raise exception 'FAIL B sees more than the own profile'; end if;
  perform pg_temp.act_as(a);
  foreach tbl in array array['+14155550123', '+91 98765 43210', '+915876543210', '9876543210', '+9198765432101', '+91987654321'] loop
    if not pg_temp.fails(format('update public.profiles set whatsapp = %L where user_id = %L', tbl, a)) then raise exception 'FAIL profile accepted the number %', tbl; end if;
  end loop;
  if not pg_temp.fails(format('update public.profiles set name = %L where user_id = %L', repeat('x', 41), a)) then raise exception 'FAIL profile accepted a name over 40 characters'; end if;
  update public.profiles set whatsapp = '' where user_id = a::uuid;
  update public.profiles set name = 'Older', updated_at = '2026-11-11T09:00:00Z' where user_id = a::uuid;
  if (select name from public.profiles where user_id = a::uuid) <> 'Raj' then raise exception 'FAIL an older profile change replaced a newer one'; end if;
  update public.profiles set name = 'Newer', updated_at = '2026-11-11T11:00:00Z' where user_id = a::uuid;
  if (select name from public.profiles where user_id = a::uuid) <> 'Newer' then raise exception 'FAIL a newer profile change was ignored'; end if;
  if not pg_temp.fails(format('delete from public.profiles where user_id = %L', a)) then raise exception 'FAIL a profile row could be deleted by its owner'; end if;
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select 1 from public.profiles') then raise exception 'FAIL anon could read profiles'; end if;
  raise notice 'PASS profiles: own row only, +91 numbers only, email from the account, latest change wins';

  -- =========================================================================
  -- 9. THE SIGN-IN RECORD: ONLY YOUR OWN SESSIONS AND EVENTS, NO IP ADDRESS, NOTHING FOR ANONYMOUS VISITORS
  -- =========================================================================
  reset role;
  insert into auth.sessions (id, user_id, created_at, user_agent)
    values ('11111111-1111-4111-8111-111111111111', a::uuid, '2026-11-10T08:00:00Z', 'Mozilla/5.0 Chrome/150 Macintosh'),
           ('22222222-2222-4222-8222-222222222222', a::uuid, '2026-11-11T09:00:00Z', 'Mozilla/5.0 Firefox/140 Windows'),
           ('33333333-3333-4333-8333-333333333333', b::uuid, '2026-11-11T09:30:00Z', 'Mozilla/5.0 Safari/20 iPhone');
  insert into auth.audit_log_entries (instance_id, id, payload, created_at, ip_address)
    values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), json_build_object('actor_id', a, 'action', 'login'), '2026-11-11T09:00:00Z', '203.0.113.7'),
           ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), json_build_object('actor_id', a, 'action', 'user_modified'), '2026-11-11T09:05:00Z', '203.0.113.7'),
           ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), json_build_object('actor_id', a, 'action', 'token_refreshed'), '2026-11-11T09:06:00Z', '203.0.113.7'),
           ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), json_build_object('actor_id', b, 'action', 'login'), '2026-11-11T09:30:00Z', '198.51.100.9');
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated', 'session_id', '22222222-2222-4222-8222-222222222222')::text, true);
  set local role authenticated;
  if (select count(*) from public.my_sessions()) <> 2 then raise exception 'FAIL A does not see exactly the own two sessions'; end if;
  if (select count(*) from public.my_sessions() where is_current) <> 1 or not (select is_current from public.my_sessions() where id = '22222222-2222-4222-8222-222222222222') then raise exception 'FAIL the current session is not marked'; end if;
  if (select user_agent from public.my_sessions() order by created_at desc limit 1) <> 'Mozilla/5.0 Firefox/140 Windows' then raise exception 'FAIL sessions are not newest first'; end if;
  if (select count(*) from public.my_sign_in_log()) <> 2 then raise exception 'FAIL the log should hold the own login and password change only (a token refresh and B''s login are left out)'; end if;
  if (select action from public.my_sign_in_log() limit 1) <> 'user_modified' then raise exception 'FAIL the log is not newest first'; end if;
  if (select count(*) from public.my_sign_in_log(1)) <> 1 then raise exception 'FAIL the log ignores its limit'; end if;
  if exists (select 1 from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name where r.routine_schema = 'public' and r.routine_name in ('my_sessions', 'my_sign_in_log') and p.parameter_mode = 'OUT' and p.parameter_name in ('ip', 'ip_address', 'user_id')) then raise exception 'FAIL a sign-in function returns an address or an id of a person'; end if;
  perform pg_temp.act_as(b);
  if (select count(*) from public.my_sessions()) <> 1 or (select count(*) from public.my_sign_in_log()) <> 1 then raise exception 'FAIL B sees something other than the own session and login'; end if;
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select * from public.my_sessions()') or not pg_temp.fails('select * from public.my_sign_in_log()') then raise exception 'FAIL anon could call the sign-in functions'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if (select count(*) from public.my_sessions()) <> 0 or (select count(*) from public.my_sign_in_log()) <> 0 then raise exception 'FAIL a token without a user id got sign-in data'; end if;
  raise notice 'PASS sign-in record: own sessions and events only, current session marked, no address, nothing for anonymous visitors';

  -- =========================================================================
  -- 10. INCOME: PRIVATE TO ITS OWNER, A KNOWN KIND, NEVER IN A GROUP
  -- =========================================================================
  reset role;
  perform pg_temp.act_as(a);
  insert into public.entries (id, owner_id, entry_date, category, amount, kind) values ('a1000000-0000-4000-8000-000000000001', a::uuid, '2026-11-11', 'Salary', 50000, 'in');
  if (select kind from public.entries where id = 'a1000000-0000-4000-8000-000000000001') <> 'in' then raise exception 'FAIL an income entry was not stored as income'; end if;
  insert into public.entries (id, owner_id, entry_date, category, amount) values ('a1000000-0000-4000-8000-000000000002', a::uuid, '2026-11-11', 'Rent', 100);
  if (select kind from public.entries where id = 'a1000000-0000-4000-8000-000000000002') <> 'out' then raise exception 'FAIL an entry sent without a kind is not spending'; end if;
  if not pg_temp.fails(format('insert into public.entries (id, owner_id, entry_date, category, amount, kind) values (''a1000000-0000-4000-8000-000000000003'', %L, ''2026-11-11'', ''Salary'', 1, ''sideways'')', a)) then raise exception 'FAIL an unknown kind was accepted'; end if;
  if not pg_temp.fails(format('insert into public.entries (id, owner_id, entry_date, category, amount, kind, share_of) values (''a1000000-0000-4000-8000-000000000004'', %L, ''2026-11-11'', ''Refund'', 1, ''in'', %L)', a, 'a1000000-0000-4000-8000-000000000002')) then raise exception 'FAIL income recording a share of a shared expense was accepted'; end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.entries'::regclass and conname = 'entries_income_private' and pg_get_constraintdef(oid) ilike '%group_id IS NULL%') then raise exception 'FAIL income is not barred from groups'; end if;
  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.entries where kind = ''in''') <> 0 then raise exception 'FAIL B can read A income'; end if;
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select 1 from public.entries') then raise exception 'FAIL anon could read entries'; end if;
  raise notice 'PASS income: private to its owner, a known kind, never in a group';


end $$;

-- ===========================================================================
-- 11 and 12 run as a third block with their own people (the first block's A made its 10 groups already)
-- ===========================================================================
reset role;
select set_config('request.jwt.claims', '', true);
insert into auth.users (id) values
  ('ffff0001-ffff-4fff-8fff-ffffffff0001'), ('ffff0002-ffff-4fff-8fff-ffffffff0002'),
  ('ffff0003-ffff-4fff-8fff-ffffffff0003'), ('ffff0004-ffff-4fff-8fff-ffffffff0004');

do $$
declare
  a constant text := 'ffff0001-ffff-4fff-8fff-ffffffff0001';
  b constant text := 'ffff0002-ffff-4fff-8fff-ffffffff0002';
  c constant text := 'ffff0003-ffff-4fff-8fff-ffffffff0003';
  d constant text := 'ffff0004-ffff-4fff-8fff-ffffffff0004';
  fn text; gid7 uuid; gx uuid; sg uuid; sg2 uuid; sgs uuid[]; tid uuid; doc jsonb; pcode text; xcode text; ccode2 text; dname text; i int;
begin
  -- =========================================================================
  -- 11. PRIMARY ADMIN
  -- =========================================================================
  reset role;
  perform pg_temp.act_as(a);
  gid7 := public.create_group('Primary test', 'family', 'Asha');
  select i.code into pcode from public.group_invites i where i.group_id = gid7;
  perform pg_temp.act_as(b); perform public.join_group(pcode, 'Ravi');
  perform pg_temp.act_as(c); perform public.join_group(pcode, 'Cee');
  reset role;
  if (select primary_admin from public.groups where id = gid7) is distinct from a::uuid then raise exception 'FAIL the creator is not the primary admin'; end if;
  perform pg_temp.act_as(a);
  if not public.is_primary_admin(gid7) then raise exception 'FAIL is_primary_admin is false for the creator'; end if;
  perform public.make_admin(gid7, b::uuid);
  perform public.make_admin(gid7, c::uuid);
  perform pg_temp.act_as(b);
  if not pg_temp.fails(format($q$select public.remove_member(%L, %L)$q$, gid7, c)) then raise exception 'FAIL an admin who is not primary removed another admin'; end if;
  perform pg_temp.act_as(a);
  perform public.revoke_admin(gid7, c::uuid);
  perform pg_temp.act_as(b);
  if public.is_primary_admin(gid7) then raise exception 'FAIL is_primary_admin is true for a plain admin'; end if;
  if not pg_temp.fails(format($q$select public.make_admin(%L, %L)$q$, gid7, c)) then raise exception 'FAIL an admin who is not primary made someone admin'; end if;
  if not pg_temp.fails(format($q$select public.revoke_admin(%L, %L)$q$, gid7, a)) then raise exception 'FAIL an admin who is not primary took admin rights away'; end if;
  if not pg_temp.fails(format($q$select public.make_primary_admin(%L, %L)$q$, gid7, b)) then raise exception 'FAIL an admin who is not primary made themself primary'; end if;
  if not pg_temp.fails(format($q$select public.remove_member(%L, %L)$q$, gid7, a)) then raise exception 'FAIL the primary admin was removed'; end if;
  if not pg_temp.fails(format($q$select public.claim_primary_admin(%L)$q$, gid7)) then raise exception 'FAIL a group with a primary admin was claimed'; end if;
  if not pg_temp.fails(format($q$update public.groups set primary_admin = %L where id = %L$q$, b, gid7)) then raise exception 'FAIL an app user wrote groups.primary_admin directly'; end if;
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.make_primary_admin(%L, %L)$q$, gid7, c)) then raise exception 'FAIL a member made themself primary'; end if;
  perform pg_temp.act_as(a);
  if not pg_temp.fails(format($q$select public.leave_group(%L)$q$, gid7)) then raise exception 'FAIL the primary admin left without handing over'; end if;
  if not pg_temp.fails(format($q$select public.revoke_admin(%L, %L)$q$, gid7, a)) then raise exception 'FAIL the primary admin revoked their own admin rights'; end if;
  if not pg_temp.fails(format($q$select public.make_primary_admin(%L, %L)$q$, gid7, d)) then raise exception 'FAIL the primary role went to someone outside the group'; end if;
  perform public.make_primary_admin(gid7, b::uuid);
  if public.is_primary_admin(gid7) then raise exception 'FAIL A is still primary after handing over'; end if;
  if (select role from public.group_members where group_id = gid7 and user_id = a::uuid) <> 'admin' then raise exception 'FAIL A lost admin rights by handing over'; end if;
  if not pg_temp.fails(format($q$select public.make_admin(%L, %L)$q$, gid7, c)) then raise exception 'FAIL the old primary admin still gives admin rights'; end if;
  perform pg_temp.act_as(b);
  perform public.revoke_admin(gid7, a::uuid);
  if (select role from public.group_members where group_id = gid7 and user_id = a::uuid) <> 'member' then raise exception 'FAIL revoke_admin did not make A a member'; end if;
  if not pg_temp.fails(format($q$select public.revoke_admin(%L, %L)$q$, gid7, b)) then raise exception 'FAIL the primary admin was demoted'; end if;
  perform pg_temp.act_as(a);
  perform public.leave_group(gid7); -- a plain member with nothing owed may leave
  -- a group whose primary admin is gone (the account was deleted): the longest-standing admin takes over
  reset role;
  update public.groups set primary_admin = null where id = gid7;
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.claim_primary_admin(%L)$q$, gid7)) then raise exception 'FAIL a plain member took over a group'; end if;
  perform pg_temp.act_as(b);
  perform public.claim_primary_admin(gid7);
  if not public.is_primary_admin(gid7) then raise exception 'FAIL the longest-standing admin could not take over'; end if;
  -- the backfill for groups made before 1.28
  reset role;
  update public.groups set primary_admin = null where id = gid7;
  update public.groups g set primary_admin = coalesce(
      (select m.user_id from public.group_members m where m.group_id = g.id and m.user_id = g.created_by and m.left_at is null and m.role = 'admin'),
      (select m.user_id from public.group_members m where m.group_id = g.id and m.left_at is null and m.role = 'admin' order by m.joined_at, m.user_id limit 1))
    where g.primary_admin is null and g.id = gid7;
  if (select primary_admin from public.groups where id = gid7) is distinct from b::uuid then raise exception 'FAIL the backfill picked the wrong primary admin (A, the creator, left; B is the admin)'; end if;
  -- a group with people but no admin (the only admin's account is gone): not a stranger with an old code, but its longest-standing member
  perform pg_temp.act_as(a);
  gx := public.create_group('No admin left', 'family', 'Asha');
  select i.code into xcode from public.group_invites i where i.group_id = gx;
  perform pg_temp.act_as(b); perform public.join_group(xcode, 'Ravi');
  perform pg_temp.act_as(c); perform public.join_group(xcode, 'Cee');
  reset role;
  update public.group_members set role = 'member' where group_id = gx;
  update public.groups set primary_admin = null where id = gx;
  perform pg_temp.act_as(d);
  perform public.join_group(xcode, 'Dev'); -- a stranger holding the code joins as a plain member only
  if (select role from public.group_members where group_id = gx and user_id = d::uuid) <> 'member' then raise exception 'FAIL a stranger with an old code became admin of a group that has people'; end if;
  if not pg_temp.fails(format($q$select public.claim_primary_admin(%L)$q$, gx)) then raise exception 'FAIL a newcomer took over a group with no admin'; end if;
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.claim_primary_admin(%L)$q$, gx)) then raise exception 'FAIL a member who is not the longest-standing took over'; end if;
  perform pg_temp.act_as(b);
  if not pg_temp.fails(format($q$select public.claim_primary_admin(%L)$q$, gx)) then raise exception 'FAIL a member who is not the longest-standing took over (B)'; end if;
  perform pg_temp.act_as(a); -- A made the group and joined first
  perform public.claim_primary_admin(gx);
  if not public.is_primary_admin(gx) then raise exception 'FAIL the longest-standing member could not take over a group with no admin'; end if;
  if (select role from public.group_members where group_id = gx and user_id = a::uuid) <> 'admin' then raise exception 'FAIL the member who took over is not an admin'; end if;
  perform pg_temp.act_as(d); perform public.leave_group(gx); -- D shares nothing with A again
  raise notice 'PASS primary admin: only they give or take admin rights; cannot be removed, demoted or leave without handing over; handover and take-over work';

  -- =========================================================================
  -- 12. THE CIRCLE
  -- =========================================================================
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select * from public.my_circle()') or not pg_temp.fails('select public.circle_new_invite()') or not pg_temp.fails($q$select public.circle_join('aaaaaaaaaaaa')$q$) then
    raise exception 'FAIL anon could use the Circle'; end if;
  perform pg_temp.act_as(d);
  insert into public.profiles (user_id, name) values (d::uuid, 'Dev Name');
  perform pg_temp.act_as(a);
  if not pg_temp.fails('select * from public.circle_links') or not pg_temp.fails('select * from public.circle_invites') then raise exception 'FAIL an app user read a Circle table directly'; end if;
  if not pg_temp.fails($q$insert into public.circle_links (user_a, user_b) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd')$q$) then raise exception 'FAIL an app user wrote a Circle link directly'; end if;
  if not pg_temp.fails('select public.circle_link_count(auth.uid())') then raise exception 'FAIL an app user called the internal Circle counter'; end if;
  -- people from shared groups are in the Circle without a link (A left the first group above, so A and B share a new one)
  perform pg_temp.act_as(a);
  gid7 := public.create_group('Circle test', 'family', 'Asha');
  select i.code into pcode from public.group_invites i where i.group_id = gid7;
  perform pg_temp.act_as(b); perform public.join_group(pcode, 'Ravi');
  perform pg_temp.act_as(a);
  if (select count(*) from public.my_circle() where linked) <> 0 then raise exception 'FAIL A has linked people before linking anyone'; end if;
  if not exists (select 1 from public.my_circle() where user_id = b::uuid and not linked and 'Circle test' = any (shared_groups)) then raise exception 'FAIL a group member is not in the Circle through the group'; end if;
  if exists (select 1 from public.my_circle() where user_id = d::uuid) then raise exception 'FAIL D, who shares nothing with A yet, is in A''s Circle'; end if;
  -- link by code
  pcode := public.circle_new_invite();
  if pcode !~ '^[0-9a-f]{20}$' then raise exception 'FAIL the Circle code has the wrong shape'; end if;
  if not pg_temp.fails(format($q$select public.circle_join(%L)$q$, pcode)) then raise exception 'FAIL someone used their own Circle code'; end if;
  perform pg_temp.act_as(d);
  if not pg_temp.fails($q$select public.circle_join('00000000000000000000')$q$) then raise exception 'FAIL a code that does not exist was accepted'; end if;
  dname := public.circle_join(pcode);
  if dname is distinct from '' then raise exception 'FAIL circle_join returned %, A has no profile name', dname; end if;
  if not pg_temp.fails(format($q$select public.circle_join(%L)$q$, pcode)) then raise exception 'FAIL a Circle code worked twice'; end if;
  if not exists (select 1 from public.my_circle() where user_id = a::uuid and linked) then raise exception 'FAIL D does not have A in the Circle'; end if;
  -- the code stays used even if the person who used it deletes their account (used_by is then emptied)
  reset role;
  update public.circle_invites set used_by = null where code = pcode;
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.circle_join(%L)$q$, pcode)) then raise exception 'FAIL a used Circle code worked again after its user was gone'; end if;
  perform pg_temp.act_as(b);
  insert into public.profiles (user_id, name) values (b::uuid, 'Bee Real Name');
  perform pg_temp.act_as(a);
  if not exists (select 1 from public.my_circle() where user_id = b::uuid and not linked and name = 'Ravi') then raise exception 'FAIL a person known only through a group is shown by their profile name, not the name they use in the group'; end if;
  if not exists (select 1 from public.my_circle() where user_id = d::uuid and linked and name = 'Dev Name') then raise exception 'FAIL A does not have D (by profile name) in the Circle'; end if;
  perform pg_temp.act_as(c);
  if exists (select 1 from public.my_circle() where user_id = d::uuid) then raise exception 'FAIL C can see D, whom C shares nothing with'; end if;
  if (select string_agg(a2.proargnames[i2], ',' order by i2) from pg_proc a2, generate_subscripts((select proargnames from pg_proc where oid = 'public.my_circle()'::regprocedure), 1) i2
       where a2.oid = 'public.my_circle()'::regprocedure and (a2.proargmodes)[i2] = 't') <> 'user_id,name,linked,shared_groups' then
    raise exception 'FAIL my_circle returns more than an id, a name, the link flag and the shared group names'; end if;
  -- an expired code does not work
  perform pg_temp.act_as(a);
  ccode2 := public.circle_new_invite();
  reset role;
  update public.circle_invites set expires_at = now() - interval '1 minute' where code = ccode2;
  perform pg_temp.act_as(c);
  if not pg_temp.fails(format($q$select public.circle_join(%L)$q$, ccode2)) then raise exception 'FAIL an expired Circle code worked'; end if;
  -- removing a link works both ways and leaves group members alone
  perform pg_temp.act_as(d);
  perform public.circle_remove(a::uuid);
  if exists (select 1 from public.my_circle() where user_id = a::uuid) then raise exception 'FAIL D still has A after removing the link'; end if;
  perform pg_temp.act_as(a);
  if exists (select 1 from public.my_circle() where user_id = d::uuid) then raise exception 'FAIL A still has D after D removed the link'; end if;
  perform public.circle_remove(b::uuid); -- B is only there through the group: nothing to remove, and no error
  if not exists (select 1 from public.my_circle() where user_id = b::uuid) then raise exception 'FAIL removing a link took away a person from a shared group'; end if;
  -- limits: 10 unused codes, 100 linked people
  reset role;
  delete from public.circle_invites;
  perform pg_temp.act_as(a);
  for i in 1..10 loop perform public.circle_new_invite(); end loop;
  if not pg_temp.fails('select public.circle_new_invite()') then raise exception 'FAIL an 11th unused Circle code was made'; end if;
  reset role;
  delete from public.circle_invites;
  insert into auth.users (id) select gen_random_uuid() from generate_series(1, 100);
  insert into public.circle_links (user_a, user_b)
    select least(a::uuid, u.id), greatest(a::uuid, u.id) from auth.users u
     where u.id not in (a::uuid, b::uuid, c::uuid, d::uuid) limit 100;
  perform pg_temp.act_as(a);
  if not pg_temp.fails('select public.circle_new_invite()') then raise exception 'FAIL a Circle of 100 linked people made another code'; end if;
  raise notice 'PASS Circle: links only by single-use code, nobody reads the tables, strangers stay invisible, removing works, limits hold';

  -- =========================================================================
  -- 13. SHARED GOALS
  -- =========================================================================
  reset role;
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select public.my_shared_goals()') or not pg_temp.fails($q$select public.create_shared_goal('x', 1, current_date + 5, 'x')$q$) then raise exception 'FAIL anon could use shared goals'; end if;
  -- a group of A, B and C: they are in each other's Circle through it; D is a stranger to A
  perform pg_temp.act_as(a);
  gx := public.create_group('Goals test', 'family', 'Asha');
  select i.code into xcode from public.group_invites i where i.group_id = gx;
  perform pg_temp.act_as(b); perform public.join_group(xcode, 'Ravi');
  perform pg_temp.act_as(c); perform public.join_group(xcode, 'Cee');
  perform pg_temp.act_as(a);
  if not pg_temp.fails('select * from public.shared_goals') or not pg_temp.fails('select * from public.shared_goal_members') or not pg_temp.fails('select * from public.shared_goal_topups') then raise exception 'FAIL an app user read a shared goal table directly'; end if;
  if not pg_temp.fails($q$insert into public.shared_goals (name, target, target_date, created_by) values ('x', 1, current_date + 5, 'ffff0001-ffff-4fff-8fff-ffffffff0001')$q$) then raise exception 'FAIL an app user wrote a shared goal directly'; end if;
  foreach fn in array array['circle_has(uuid,uuid)', 'shared_goal_count(uuid)', 'shared_goal_people(uuid)', 'lock_shared_goal(uuid)', 'ask_to_join_shared_goal(uuid,uuid,uuid)'] loop
    if has_function_privilege('authenticated', 'public.' || fn, 'execute') or has_function_privilege('anon', 'public.' || fn, 'execute') then raise exception 'FAIL internal function % can be run by the app', fn; end if;
  end loop;
  -- bad input
  if not pg_temp.fails($q$select public.create_shared_goal('', 100, current_date + 5, 'Asha')$q$) then raise exception 'FAIL a goal with no name was made'; end if;
  if not pg_temp.fails($q$select public.create_shared_goal('x', 0, current_date + 5, 'Asha')$q$) then raise exception 'FAIL a goal with a zero target was made'; end if;
  if not pg_temp.fails($q$select public.create_shared_goal('x', 100.555, current_date + 5, 'Asha')$q$) then raise exception 'FAIL a target with 3 decimals was accepted'; end if;
  if not pg_temp.fails($q$select public.create_shared_goal('x', 100, current_date - 3, 'Asha')$q$) then raise exception 'FAIL a goal with a date in the past was made'; end if;
  if not pg_temp.fails(format($q$select public.create_shared_goal('x', 100, current_date + 5, 'Asha', array[%L]::uuid[])$q$, d)) then raise exception 'FAIL a stranger (not in the Circle) was invited'; end if;
  if not pg_temp.fails(format($q$select public.create_shared_goal('x', 100, current_date + 5, 'Asha', array[%L]::uuid[])$q$, a)) then raise exception 'FAIL the creator invited themself'; end if;
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL a failed create left a goal behind'; end if;
  -- make one, inviting B and C
  sg := public.create_shared_goal('Trip fund', 30000, current_date + 90, 'Asha', array[b::uuid, c::uuid]);
  doc := public.my_shared_goals();
  if jsonb_array_length(doc -> 'goals') <> 1 or (doc -> 'goals' -> 0 ->> 'me') <> 'active' or jsonb_array_length(doc -> 'goals' -> 0 -> 'members') <> 3 then raise exception 'FAIL the creator does not see the goal with 3 people'; end if;
  -- an invitation shows the goal and who made it, and nothing else
  perform pg_temp.act_as(b);
  doc := public.my_shared_goals();
  if (doc -> 'goals' -> 0 ->> 'me') <> 'invited' or (doc -> 'goals' -> 0 ->> 'creator_name') <> 'Asha' or (doc -> 'goals' -> 0 ->> 'name') <> 'Trip fund' then raise exception 'FAIL an invitation does not show the goal and its maker'; end if;
  if jsonb_array_length(doc -> 'goals' -> 0 -> 'members') <> 0 or jsonb_array_length(doc -> 'goals' -> 0 -> 'topups') <> 0 then raise exception 'FAIL an invitation shows people or top-ups'; end if;
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 10, current_date)$q$, sg)) then raise exception 'FAIL someone added a top-up to a goal they were only invited to'; end if;
  if not pg_temp.fails(format($q$select public.answer_shared_goal(%L, true, '')$q$, sg)) then raise exception 'FAIL an invitation was accepted with no name'; end if;
  perform public.answer_shared_goal(sg, true, 'Ravi');
  if not pg_temp.fails(format($q$select public.answer_shared_goal(%L, true, 'Ravi')$q$, sg)) then raise exception 'FAIL an invitation was answered twice'; end if;
  perform pg_temp.act_as(c);
  perform public.answer_shared_goal(sg, false, '');
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL a declined goal is still shown'; end if;
  -- a stranger sees and can do nothing
  perform pg_temp.act_as(d);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL a stranger sees a shared goal'; end if;
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 10, current_date)$q$, sg)) or not pg_temp.fails(format($q$select public.delete_shared_goal(%L)$q$, sg))
     or not pg_temp.fails(format($q$select public.answer_shared_goal(%L, true, 'Dev')$q$, sg)) or not pg_temp.fails(format($q$select public.leave_shared_goal(%L)$q$, sg)) then raise exception 'FAIL a stranger changed a shared goal'; end if;
  -- top-ups
  perform pg_temp.act_as(b);
  tid := gen_random_uuid();
  perform public.add_shared_topup(sg, tid, 500, current_date);
  perform public.add_shared_topup(sg, tid, 500, current_date); -- the same top-up sent again is stored once
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 0, current_date)$q$, sg)) or not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 5, current_date + 3)$q$, sg)) then raise exception 'FAIL a bad top-up was accepted'; end if;
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 5, '-infinity')$q$, sg)) or not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 5, current_date + 30)$q$, sg)) then raise exception 'FAIL a top-up with an impossible day was accepted'; end if;
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, %L, 501, current_date)$q$, sg, tid)) then raise exception 'FAIL a top-up id already used for another amount was silently ignored'; end if;
  if not pg_temp.fails($q$select public.create_shared_goal('x', 100, 'infinity', 'Asha')$q$) then raise exception 'FAIL a goal on the day infinity was made'; end if;
  perform pg_temp.act_as(a);
  perform public.add_shared_topup(sg, gen_random_uuid(), 1000, current_date);
  doc := public.my_shared_goals();
  if (select coalesce(sum((t ->> 'amount')::numeric), 0) from jsonb_array_elements(doc -> 'goals' -> 0 -> 'topups') t) <> 1500 or jsonb_array_length(doc -> 'goals' -> 0 -> 'topups') <> 2 then raise exception 'FAIL the top-ups do not add up to 1500 in 2 rows'; end if;
  if not exists (select 1 from jsonb_array_elements(doc -> 'goals' -> 0 -> 'topups') t where t ->> 'user_id' = b and (t ->> 'amount')::numeric = 500) then raise exception 'FAIL B''s top-up does not show who made it'; end if;
  perform pg_temp.act_as(b);
  if not pg_temp.fails(format($q$select public.remove_shared_topup(%L, (select (t ->> 'id')::uuid from jsonb_array_elements(public.my_shared_goals() -> 'goals' -> 0 -> 'topups') t where t ->> 'user_id' = %L))$q$, sg, a)) then raise exception 'FAIL B removed A''s top-up'; end if;
  -- only the creator changes the goal
  if not pg_temp.fails(format($q$select public.edit_shared_goal(%L, 'Mine now', 1, current_date + 5)$q$, sg)) or not pg_temp.fails(format($q$select public.delete_shared_goal(%L)$q$, sg))
     or not pg_temp.fails(format($q$select public.invite_to_shared_goal(%L, %L)$q$, sg, c)) or not pg_temp.fails(format($q$select public.remove_from_shared_goal(%L, %L)$q$, sg, a)) then raise exception 'FAIL a member changed a goal they did not make'; end if;
  perform pg_temp.act_as(a);
  perform public.edit_shared_goal(sg, 'Trip fund 2', 40000, current_date + 120);
  if (public.my_shared_goals() -> 'goals' -> 0 ->> 'name') <> 'Trip fund 2' then raise exception 'FAIL the creator could not edit the goal'; end if;
  if not pg_temp.fails(format($q$select public.leave_shared_goal(%L)$q$, sg)) then raise exception 'FAIL the creator left their own goal'; end if;
  -- someone who said no is not asked again for that goal
  perform public.invite_to_shared_goal(sg, c::uuid);
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL someone who declined was asked again'; end if;
  -- an invitation can be withdrawn
  perform pg_temp.act_as(a);
  sg2 := public.create_shared_goal('Gift', 100, current_date + 30, 'Asha', array[c::uuid]);
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 1 then raise exception 'FAIL C was not asked to the second goal'; end if;
  perform pg_temp.act_as(a);
  perform public.remove_from_shared_goal(sg2, c::uuid);
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL a withdrawn invitation is still shown'; end if;
  -- an invitation lapses after 30 days
  perform pg_temp.act_as(a);
  perform public.invite_to_shared_goal(sg2, c::uuid);
  reset role;
  update public.shared_goal_members set invited_at = now() - interval '31 days' where goal_id = sg2 and user_id = c::uuid;
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL a lapsed invitation is still shown'; end if;
  if not pg_temp.fails(format($q$select public.answer_shared_goal(%L, true, 'Cee')$q$, sg2)) then raise exception 'FAIL a lapsed invitation was accepted'; end if;
  perform pg_temp.act_as(a);
  perform public.invite_to_shared_goal(sg2, c::uuid); -- asking again after it lapsed works
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 1 then raise exception 'FAIL a lapsed invitation could not be renewed'; end if;
  -- leaving the Circle withdraws the pending invitations between the two
  perform pg_temp.act_as(a);
  perform public.circle_remove(c::uuid);
  perform pg_temp.act_as(c);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL circle_remove left a pending invitation'; end if;
  -- nobody is flooded: at most 3 waiting from one creator
  perform pg_temp.act_as(a);
  perform public.create_shared_goal('P1', 100, current_date + 30, 'Asha', array[c::uuid]);
  perform public.create_shared_goal('P2', 100, current_date + 30, 'Asha', array[c::uuid]);
  perform public.create_shared_goal('P3', 100, current_date + 30, 'Asha', array[c::uuid]);
  if not pg_temp.fails($q$select public.create_shared_goal('P4', 100, current_date + 30, 'Asha', array['ffff0003-ffff-4fff-8fff-ffffffff0003']::uuid[])$q$) then raise exception 'FAIL a fourth waiting invitation from one creator was allowed'; end if;
  if jsonb_array_length((select jsonb_agg(x) from jsonb_array_elements(public.my_shared_goals() -> 'goals') x where x ->> 'name' = 'P4')) is not null then raise exception 'FAIL a refused create left a goal behind'; end if;
  perform pg_temp.act_as(c);
  if (select count(*) from jsonb_array_elements(public.my_shared_goals() -> 'goals') x where x ->> 'me' = 'invited') <> 3 then raise exception 'FAIL C does not hold exactly 3 invitations'; end if;
  reset role;
  delete from public.shared_goals where name in ('P1', 'P2', 'P3', 'Gift');
  -- leaving: the top-ups stay for the others, as left; the one who left sees nothing and cannot add more
  perform pg_temp.act_as(b);
  perform public.leave_shared_goal(sg);
  if jsonb_array_length(public.my_shared_goals() -> 'goals') <> 0 then raise exception 'FAIL someone who left still sees the goal'; end if;
  if not pg_temp.fails(format($q$select public.add_shared_topup(%L, gen_random_uuid(), 10, current_date)$q$, sg)) then raise exception 'FAIL someone who left added a top-up'; end if;
  perform pg_temp.act_as(a);
  doc := public.my_shared_goals();
  if (select count(*) from jsonb_array_elements(doc -> 'goals' -> 0 -> 'members') m where m ->> 'user_id' = b and m ->> 'state' = 'left') <> 1 then raise exception 'FAIL B is not shown as left'; end if;
  if (select coalesce(sum((t ->> 'amount')::numeric), 0) from jsonb_array_elements(doc -> 'goals' -> 0 -> 'topups') t) <> 1500 then raise exception 'FAIL the top-ups of someone who left disappeared'; end if;
  -- the creator removes an active member
  perform public.invite_to_shared_goal(sg, b::uuid);
  perform pg_temp.act_as(b); perform public.answer_shared_goal(sg, true, 'Ravi');
  perform pg_temp.act_as(a); perform public.remove_from_shared_goal(sg, b::uuid);
  if (select count(*) from jsonb_array_elements(public.my_shared_goals() -> 'goals' -> 0 -> 'members') m where m ->> 'user_id' = b and m ->> 'state' = 'left') <> 1 then raise exception 'FAIL a removed member is not shown as left'; end if;
  -- limits: 10 people in a goal, 20 goals for a person
  reset role;
  perform pg_temp.act_as(a);
  sgs := array[]::uuid[];
  for i in 1..19 loop sgs := sgs || public.create_shared_goal('Goal ' || i, 100, current_date + 30, 'Asha'); end loop;
  if not pg_temp.fails($q$select public.create_shared_goal('One too many', 100, current_date + 30, 'Asha')$q$) then raise exception 'FAIL a 21st shared goal was made'; end if;
  -- delete takes everything with it
  perform public.delete_shared_goal(sg);
  reset role;
  if (select count(*) from public.shared_goal_topups where goal_id = sg) <> 0 or (select count(*) from public.shared_goal_members where goal_id = sg) <> 0 then raise exception 'FAIL deleting a goal left its people or top-ups'; end if;
  raise notice 'PASS shared goals: only members and invitees see them, only the creator changes them, top-ups are own, strangers cannot invite or read, limits hold';

  -- =========================================================================
  -- 14. SHARED UDHAAR (version 2.0)
  -- =========================================================================
  declare
    e constant text := 'ffff0005-ffff-4fff-8fff-ffffffff0005';
    w constant text := 'ffff0006-ffff-4fff-8fff-ffffffff0006'; -- the writer (A and B of the blocks above have full Circles)
    o constant text := 'ffff0007-ffff-4fff-8fff-ffffffff0007'; -- the other person
    su1 uuid := gen_random_uuid(); su2 uuid := gen_random_uuid(); cc text; sdoc jsonb;
  begin
    reset role;
    insert into auth.users (id) values (e::uuid), (w::uuid), (o::uuid) on conflict do nothing;
    if exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and table_name = 'shared_udhaar' and grantee in ('anon', 'authenticated')) then raise exception 'FAIL the app has a grant on shared_udhaar'; end if;
    if not (select relforcerowsecurity from pg_class where oid = 'public.shared_udhaar'::regclass) then raise exception 'FAIL shared_udhaar does not force row security'; end if;
    perform pg_temp.act_as(w); cc := public.circle_new_invite();
    perform pg_temp.act_as(o); perform public.circle_join(cc); -- W and O are linked
    perform pg_temp.act_as(w);
    perform public.share_udhaar(su1, o::uuid, 'gave', 500, current_date, 'bike repair', 'Asha', 'Ravi');
    perform public.share_udhaar(su1, o::uuid, 'gave', 999, current_date, 'sent twice', 'Asha', 'Ravi'); -- the same id makes one entry
    if not pg_temp.fails(format($q$select public.share_udhaar(gen_random_uuid(), %L, 'gave', 10, current_date, '', 'Asha', 'Eve')$q$, e)) then raise exception 'FAIL an entry was shared with someone outside the Circle'; end if;
    if not pg_temp.fails(format($q$select public.share_udhaar(gen_random_uuid(), %L, 'gave', 10, current_date, '', 'Asha', 'Me')$q$, w)) then raise exception 'FAIL an entry was shared with oneself'; end if;
    if not pg_temp.fails(format($q$select public.share_udhaar(gen_random_uuid(), %L, 'gave', 0, current_date, '', 'Asha', 'Ravi')$q$, o)) then raise exception 'FAIL a zero amount was shared'; end if;
    if not pg_temp.fails(format($q$select public.answer_shared_udhaar(%L, true)$q$, su1)) then raise exception 'FAIL the writer answered their own entry'; end if;
    sdoc := public.my_shared_udhaar();
    if jsonb_array_length(sdoc -> 'entries') <> 1 or (sdoc -> 'entries' -> 0 ->> 'amount')::numeric <> 500 or sdoc -> 'entries' -> 0 ->> 'state' <> 'invited' then raise exception 'FAIL the writer does not see one waiting entry of 500'; end if;
    perform pg_temp.act_as(e);
    if jsonb_array_length(public.my_shared_udhaar() -> 'entries') <> 0 then raise exception 'FAIL a stranger sees a shared entry'; end if;
    if not pg_temp.fails(format($q$select public.settle_shared_udhaar(%L, true)$q$, su1)) then raise exception 'FAIL a stranger settled an entry'; end if;
    if not pg_temp.fails('select count(*) from public.shared_udhaar') then raise exception 'FAIL the app read shared_udhaar directly'; end if;
    perform pg_temp.act_as(o);
    sdoc := public.my_shared_udhaar();
    if sdoc -> 'entries' -> 0 ->> 'way' <> 'took' or sdoc -> 'entries' -> 0 ->> 'who' <> 'Asha' or (sdoc -> 'entries' -> 0 ->> 'mine')::boolean then raise exception 'FAIL the other person does not see it from their side'; end if;
    if not pg_temp.fails(format($q$select public.settle_shared_udhaar(%L, true)$q$, su1)) then raise exception 'FAIL an entry was settled before it was accepted'; end if;
    perform public.answer_shared_udhaar(su1, true);
    perform pg_temp.act_as(w);
    if not pg_temp.fails(format($q$select public.delete_shared_udhaar(%L)$q$, su1)) then raise exception 'FAIL an accepted open entry was deleted'; end if;
    perform pg_temp.act_as(o);
    if not pg_temp.fails(format($q$select public.delete_shared_udhaar(%L)$q$, su1)) then raise exception 'FAIL the other person deleted the entry'; end if;
    perform public.settle_shared_udhaar(su1, true);
    perform pg_temp.act_as(w);
    if not (public.my_shared_udhaar() -> 'entries' -> 0 ->> 'settled')::boolean then raise exception 'FAIL the writer does not see it settled'; end if;
    perform public.delete_shared_udhaar(su1);
    -- a declined entry: gone for the other person, shown as declined to the writer
    perform public.share_udhaar(su2, o::uuid, 'took', 300, current_date, 'chai', 'Asha', 'Ravi');
    perform pg_temp.act_as(o); perform public.answer_shared_udhaar(su2, false);
    if jsonb_array_length(public.my_shared_udhaar() -> 'entries') <> 0 then raise exception 'FAIL a declined entry still shows for the other person'; end if;
    perform pg_temp.act_as(w);
    if public.my_shared_udhaar() -> 'entries' -> 0 ->> 'state' <> 'declined' then raise exception 'FAIL the writer does not see the entry as declined'; end if;
    perform pg_temp.act_as(null);
    if not pg_temp.fails('select public.my_shared_udhaar()') then raise exception 'FAIL an anonymous visitor called my_shared_udhaar'; end if;
    reset role;
  end;
  raise notice 'PASS shared udhaar: only the two people see an entry, only Circle people can be asked, it counts after accepting, either settles, open accepted entries cannot be deleted';
end $$;

-- =====================================================================================
-- Version 2.2: repeats in a group
-- Cast: P pays the rent, Q shares it, R is in the group but not in the rent, S is a stranger.
-- =====================================================================================
reset role;
select set_config('request.jwt.claims', '', true);
insert into auth.users (id) values
  ('f2200001-0000-4000-8000-000000000001'), ('f2200001-0000-4000-8000-000000000002'),
  ('f2200001-0000-4000-8000-000000000003'), ('f2200001-0000-4000-8000-000000000004');

-- helper: the error code (SQLSTATE) a statement raises, or '' when it runs: so a check proves WHICH rule refused it
create or replace function pg_temp.code(stmt text) returns text language plpgsql as $$
begin
  execute stmt;
  return '';
exception when others then
  return sqlstate;
end $$;
grant execute on function pg_temp.code(text) to public;

do $$
declare
  p constant text := 'f2200001-0000-4000-8000-000000000001';
  q constant text := 'f2200001-0000-4000-8000-000000000002';
  r constant text := 'f2200001-0000-4000-8000-000000000003';
  s constant text := 'f2200001-0000-4000-8000-000000000004';
  rp1 constant uuid := 'f2200002-0000-4000-8000-000000000001'; -- Rent, P pays, P 10,000 and Q 8,000
  rp2 constant uuid := 'f2200002-0000-4000-8000-000000000002'; -- Internet, on the 1st, started last month
  rp3 constant uuid := 'f2200002-0000-4000-8000-000000000003'; -- in a trip that gets closed
  rp4 constant uuid := 'f2200002-0000-4000-8000-000000000004'; -- stopped while this month is still open
  rp5 constant uuid := 'f2200002-0000-4000-8000-000000000005'; -- started four months ago, so an old month is open but out of bounds
  rp6 constant uuid := 'f2200002-0000-4000-8000-000000000006'; -- on the 31st, for logging before its day
  e1 constant uuid := 'f2200003-0000-4000-8000-000000000001';
  e2 constant uuid := 'f2200003-0000-4000-8000-000000000002';
  e3 constant uuid := 'f2200003-0000-4000-8000-000000000003';
  e4 constant uuid := 'f2200003-0000-4000-8000-000000000004';
  e5 constant uuid := 'f2200003-0000-4000-8000-000000000005';
  e6 constant uuid := 'f2200003-0000-4000-8000-000000000006';
  g uuid; gt uuid; g2 uuid; g3 uuid; code text; tcode text; code2 text;
  c text; -- what a call raised, kept before the row is read back (SQL does not promise to evaluate an OR left to right)
  utc constant timestamp := now() at time zone 'UTC';
  m constant text := to_char(utc, 'YYYY-MM');                          -- this month (UTC is always "this month somewhere")
  nxt constant text := to_char(utc + interval '1 month', 'YYYY-MM');
  far constant text := to_char(utc + interval '3 months', 'YYYY-MM');  -- never this or next month anywhere on earth
  old constant text := to_char(utc - interval '3 months', 'YYYY-MM');
  today constant date := utc::date;
  last_month_end constant date := (date_trunc('month', utc) - interval '1 day')::date;
  four_ago constant date := (date_trunc('month', utc) - interval '4 months')::date;
  split constant jsonb := jsonb_build_object('f2200001-0000-4000-8000-000000000001', 10000, 'f2200001-0000-4000-8000-000000000002', 8000);
  half constant jsonb := jsonb_build_object('f2200001-0000-4000-8000-000000000001', 500, 'f2200001-0000-4000-8000-000000000002', 500);
  add_q constant text := $q$select public.add_group_repeat(%L, %L, 'Rent', '', %s, 1, %L, %L::jsonb, %L, %L)$q$;
  ahead constant date := (date_trunc('month', utc) + interval '3 months' + interval '4 days')::date; -- the 5th, in `far`
  rp7 constant uuid := gen_random_uuid(); e7 constant uuid := gen_random_uuid(); rp8 constant uuid := gen_random_uuid(); rp9 constant uuid := gen_random_uuid();
  fn text;
  i int;
  d31 date; -- this month's last day, worked out below as the script's own role (users cannot run repeat_date)
begin
  -- structure: members read, nobody writes, functions for signed-in users only, the helpers for nobody
  if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.group_repeats'::regclass) then
    raise exception 'FAIL row-level security is not enabled and forced on group_repeats'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'group_repeats') <> 1
     or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'group_repeats' and cmd = 'SELECT'
          and roles::text = '{authenticated}' and permissive = 'PERMISSIVE' and position('is_group_member' in qual) > 0) <> 1 then
    raise exception 'FAIL group_repeats must have exactly one policy, members reading'; end if;
  if has_table_privilege('anon', 'public.group_repeats', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'FAIL role anon holds a privilege on group_repeats'; end if;
  if has_table_privilege('authenticated', 'public.group_repeats', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'FAIL users can write group_repeats directly; it must go through the functions'; end if;
  foreach fn in array array['add_group_repeat(uuid,uuid,text,text,numeric,integer,uuid,jsonb,uuid,date)', 'log_group_repeat(uuid,text,uuid)',
                            'skip_group_repeat(uuid,text)', 'edit_group_repeat(uuid,numeric,integer,jsonb)', 'stop_group_repeat(uuid)'] loop
    if not has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE')
       or has_function_privilege('anon', ('public.' || fn)::regprocedure, 'EXECUTE')
       or has_function_privilege('public', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL % must be for signed-in users only', fn; end if;
    if not (select prosecdef from pg_proc where oid = ('public.' || fn)::regprocedure) then raise exception 'FAIL % is not security definer', fn; end if;
  end loop;
  foreach fn in array array['keep_repeat_link()', 'repeat_month_ok(text,integer)', 'repeat_date(text,integer)',
                            'check_repeat_split(uuid,numeric,uuid,jsonb)', 'lock_group_repeat(uuid,boolean)'] loop
    if has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE')
       or has_function_privilege('anon', ('public.' || fn)::regprocedure, 'EXECUTE') then
      raise exception 'FAIL internal function % can be run by users', fn; end if;
  end loop;
  foreach fn in array array['add_group_repeat(uuid,uuid,text,text,numeric,integer,uuid,jsonb,uuid,date)', 'log_group_repeat(uuid,text,uuid)',
                            'skip_group_repeat(uuid,text)', 'edit_group_repeat(uuid,numeric,integer,jsonb)', 'stop_group_repeat(uuid)',
                            'keep_repeat_link()', 'repeat_month_ok(text,integer)', 'repeat_date(text,integer)',
                            'check_repeat_split(uuid,numeric,uuid,jsonb)', 'lock_group_repeat(uuid,boolean)'] loop
    if not (select exists (select 1 from pg_proc p, unnest(p.proconfig) cfg where p.oid = ('public.' || fn)::regprocedure and cfg like 'search_path=%')) then
      raise exception 'FAIL % does not pin its search_path', fn; end if;
  end loop;
  if (select count(*) from pg_trigger where not tgisinternal and tgname in ('entries_keep_repeat_link', 'group_repeats_touch_synced_at')) <> 2 then
    raise exception 'FAIL the repeat triggers are missing'; end if;
  if public.repeat_date('2026-02', 31) <> date '2026-02-28' or public.repeat_date('2028-02', 30) <> date '2028-02-29'
     or public.repeat_date('2026-12', 1) <> date '2026-12-01' or public.repeat_date('2026-04', 31) <> date '2026-04-30' then
    raise exception 'FAIL a repeat on a day the month does not have is not moved to its last day'; end if;
  if not public.repeat_month_ok(m, 0) or public.repeat_month_ok(far, 1) or public.repeat_month_ok(old, 0) or public.repeat_month_ok(null, 0)
     or public.repeat_month_ok('2026-13', 0) or not public.repeat_month_ok(nxt, 1) then
    raise exception 'FAIL repeat_month_ok does not tell this month (and next, when allowed) from the rest'; end if;
  d31 := public.repeat_date(m, 31);
  raise notice 'PASS repeats structure: members read, nobody writes the table, the functions are for signed-in users and pin their search path';

  perform pg_temp.act_as(p);
  g := public.create_group('Flat 302', 'flatmates', 'Pia');
  select i.code into code from public.group_invites i where i.group_id = g;
  perform pg_temp.act_as(q); perform public.join_group(code, 'Qadir');
  perform pg_temp.act_as(r); perform public.join_group(code, 'Ria');

  -- setting one up: members who pay or share in it, a split that adds up among members, at most a year ahead (2.3.8)
  perform pg_temp.act_as(s);
  if not pg_temp.fails(format(add_q, rp1, g, 18000, p, split, e1, today)) then raise exception 'FAIL a stranger set up a repeat in a group'; end if;
  perform pg_temp.act_as(r);
  if not pg_temp.fails(format(add_q, rp1, g, 18000, p, split, e1, today)) then raise exception 'FAIL someone not in the split set up a repeat'; end if;
  perform pg_temp.act_as(p);
  if not pg_temp.fails(format(add_q, rp1, g, 14000, p, split, e1, today)) then raise exception 'FAIL a repeat whose shares do not add up was set up'; end if;
  if not pg_temp.fails(format(add_q, rp1, g, 18000, p, jsonb_build_object(p, 10000, s, 8000), e1, today)) then raise exception 'FAIL a repeat gave a share to a stranger'; end if;
  if pg_temp.code(format(add_q, rp1, g, 18000, p, split, e1, today + 368)) <> '22023' then raise exception 'FAIL a repeat started more than a year ahead'; end if;
  perform public.add_group_repeat(rp1, g, 'Rent', '', 18000, 1, p::uuid, split, e1, today);
  perform public.add_group_repeat(rp1, g, 'Rent', '', 18000, 1, p::uuid, split, e1, today); -- a retry after a lost answer
  if (select count(*) from public.entries where repeat_id = rp1) <> 1 or (select done_through from public.group_repeats where id = rp1) <> m
     or (select owner_id <> p::uuid or paid_by <> p::uuid or shares <> split or repeat_month <> m from public.entries where id = e1) then
    raise exception 'FAIL setting up a repeat did not add exactly this month''s expense and mark the month done'; end if;
  if (select change <> 'add' or changed_by <> p::uuid or created_by <> p::uuid from public.group_repeats where id = rp1) then
    raise exception 'FAIL setting up a repeat was not noted with who did it'; end if;

  -- reading: the group's members, nobody else; writing the table directly: nobody
  perform pg_temp.act_as(r);
  if pg_temp.n(format('select 1 from public.group_repeats where id = %L', rp1)) <> 1 then raise exception 'FAIL a member cannot see the group''s repeat'; end if;
  perform pg_temp.act_as(s);
  if pg_temp.n(format('select 1 from public.group_repeats where id = %L', rp1)) <> 0 then raise exception 'FAIL a stranger can see a group''s repeat'; end if;
  perform pg_temp.act_as(q);
  if not pg_temp.fails(format('update public.group_repeats set amount = 1 where id = %L', rp1)) then raise exception 'FAIL a member changed a repeat by writing the table'; end if;
  if not pg_temp.fails(format('delete from public.group_repeats where id = %L', rp1)) then raise exception 'FAIL a member deleted a repeat by writing the table'; end if;
  if not pg_temp.fails(format($q$insert into public.group_repeats (id, group_id, category, amount, day, paid_by, shares) values (gen_random_uuid(), %L, 'X', 1, 1, %L, '{}')$q$, g, q)) then
    raise exception 'FAIL a member added a repeat by writing the table'; end if;

  -- the link from an expense to its repeat and month: written by the functions only, and fixed
  if not pg_temp.fails(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares, repeat_id, repeat_month)
                                 values (%L, %L, %L, 'Rent', 18000, %L, %L, %L::jsonb, %L, %L)$q$, e4, q, today, g, p, split, rp1, nxt)) then
    raise exception 'FAIL an app request wrote an expense as logged by a repeat'; end if;
  perform pg_temp.act_as(p);
  if not pg_temp.fails(format('update public.entries set repeat_month = %L, updated_at = now() where id = %L', nxt, e1)) then raise exception 'FAIL the month a repeat logged was changed'; end if;
  if not pg_temp.fails(format('update public.entries set repeat_id = null, repeat_month = null, updated_at = now() where id = %L', e1)) then raise exception 'FAIL an expense was unlinked from its repeat'; end if;
  g2 := public.create_group('Flat 9B', 'flatmates', 'Pia');
  select i.code into code2 from public.group_invites i where i.group_id = g2;
  perform pg_temp.act_as(q); perform public.join_group(code2, 'Qadir');
  perform pg_temp.act_as(p);
  c := pg_temp.code(format('update public.entries set group_id = %L, updated_at = now() where id = %L', g2, e1));
  if c <> '23514' or (select group_id from public.entries where id = e1) <> g then
    raise exception 'FAIL a logged expense moved to another group'; end if;
  if pg_temp.code(format('update public.entries set group_id = null, paid_by = null, shares = null, updated_at = now() where id = %L', e1)) = '' then raise exception 'FAIL a logged expense was made private'; end if;
  -- even a request that sets the write marker itself is refused: only the repeat functions (running as the owner) write the link
  perform pg_temp.act_as(q);
  if pg_temp.fails(format('select set_config(''hisaab.repeat_write'', %L, true)', rp1)) then raise exception 'FAIL setting a custom value failed in the test itself'; end if;
  if pg_temp.code(format($q$insert into public.entries (id, owner_id, entry_date, category, amount, group_id, paid_by, shares, repeat_id, repeat_month)
                             values (%L, %L, %L, 'Rent', 18000, %L, %L, %L::jsonb, %L, %L)$q$, e4, q, today, g, p, split, rp1, far)) <> '42501' then
    raise exception 'FAIL a user''s own request wrote an expense as logged by a repeat'; end if;
  perform set_config('hisaab.repeat_write', '', true);
  perform pg_temp.act_as(p);
  update public.entries set amount = 15500, shares = jsonb_build_object(p, 9300, q, 6200), updated_at = now() where id = e1;
  if (select amount from public.entries where id = e1) <> 15500 then raise exception 'FAIL whoever logged a month could not change that expense'; end if;

  -- logging: this month only, once, by the people in it
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp1, m, e2)) <> '23505' then raise exception 'FAIL a month that is done was logged again (or refused for another reason)'; end if;
  if not pg_temp.fails(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp1, far, e2)) then raise exception 'FAIL a later month was logged early'; end if;
  perform public.add_group_repeat(rp2, g, 'Internet', 'Airtel', 1000, 1, p::uuid, half, e2, last_month_end);
  if (select done_through from public.group_repeats where id = rp2) <> to_char(last_month_end, 'YYYY-MM') then
    raise exception 'FAIL a repeat started with last month''s expense is not done through last month'; end if;
  perform pg_temp.act_as(r);
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp2, m, e3)) <> '42501' then raise exception 'FAIL someone not in the repeat logged it'; end if;
  perform pg_temp.act_as(p);
  perform public.add_group_repeat(rp5, g, 'Gym', '', 1000, 1, p::uuid, half, gen_random_uuid(), four_ago);
  perform pg_temp.act_as(q);
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp5, old, e3)) <> '22023' then raise exception 'FAIL a month long gone (but not done) was logged'; end if;
  perform public.log_group_repeat(rp2, m, e3);
  if (select entry_date <> (m || '-01')::date or owner_id <> q::uuid or paid_by <> p::uuid or shares <> half or note <> 'Airtel'
             or category <> 'Internet' or amount <> 1000 or repeat_id <> rp2 or repeat_month <> m from public.entries where id = e3) then
    raise exception 'FAIL the logged expense does not carry the repeat''s day, payer, split and note, added by whoever logged it'; end if;
  perform public.log_group_repeat(rp2, m, e3); -- a retry after a lost answer
  perform pg_temp.act_as(p);
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp2, m, e4)) <> '23505' then raise exception 'FAIL a second tap logged the same month again'; end if;
  -- before its day the month cannot be logged (the 31st is never before the 14th hour of the month's last day only near month end)
  perform public.add_group_repeat(rp6, g, 'Paper', '', 100, 31, p::uuid, jsonb_build_object(p, 50, q, 50), gen_random_uuid(), last_month_end);
  if utc + interval '14 hours' < d31 and pg_temp.code(format($q$select public.log_group_repeat(%L, %L, gen_random_uuid())$q$, rp6, m)) <> '22023' then
    raise exception 'FAIL a month was logged before its day'; end if;
  if (select count(*) from public.entries where repeat_id = rp2 and repeat_month = m and deleted_at is null) <> 1
     or (select done_through from public.group_repeats where id = rp2) <> m then
    raise exception 'FAIL a month was not logged exactly once'; end if;

  -- starting in a later month (2.3.8): that month is done and every month before it, so nothing can be logged or skipped until after it
  perform pg_temp.act_as(p);
  perform public.add_group_repeat(rp7, g, 'Water', '', 1000, 5, p::uuid, half, e7, ahead);
  perform public.add_group_repeat(rp7, g, 'Water', '', 1000, 5, p::uuid, half, e7, ahead); -- a retry after a lost answer
  if (select count(*) from public.entries where repeat_id = rp7) <> 1 or (select done_through from public.group_repeats where id = rp7) <> far
     or (select entry_date <> ahead or repeat_month <> far from public.entries where id = e7) then
    raise exception 'FAIL a repeat starting in a later month did not add exactly its first expense and mark that month done'; end if;
  perform pg_temp.act_as(q);
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, gen_random_uuid())$q$, rp7, m)) <> '23505' then raise exception 'FAIL a month before the start was logged'; end if;
  if pg_temp.code(format($q$select public.skip_group_repeat(%L, %L)$q$, rp7, m)) <> '23505' then raise exception 'FAIL a month before the start was skipped'; end if;
  if pg_temp.code(format($q$select public.skip_group_repeat(%L, %L)$q$, rp7, to_char(ahead + interval '1 month', 'YYYY-MM'))) <> '22023' then raise exception 'FAIL the month after a start far ahead was skipped'; end if;

  -- next month, and exactly a year from today, are the start of a repeat too; each is stopped again, so the limit below is not used up
  perform pg_temp.act_as(p);
  perform public.add_group_repeat(rp8, g, 'Milk', '', 1000, 1, p::uuid, half, gen_random_uuid(), (nxt || '-01')::date);
  perform public.add_group_repeat(rp9, g, 'Fee', '', 1000, 1, p::uuid, half, gen_random_uuid(), (today + interval '1 year')::date);
  if (select done_through from public.group_repeats where id = rp8) <> nxt
     or (select done_through from public.group_repeats where id = rp9) <> to_char(today + interval '1 year', 'YYYY-MM') then
    raise exception 'FAIL a repeat starting next month, or in a year, is not done through its first month'; end if;
  perform public.stop_group_repeat(rp8);
  perform public.stop_group_repeat(rp9);

  -- skipping: this month, or next month once this one is done; the people in it; noted with who did it
  perform pg_temp.act_as(r);
  if not pg_temp.fails(format($q$select public.skip_group_repeat(%L, %L)$q$, rp1, nxt)) then raise exception 'FAIL someone not in the repeat skipped it'; end if;
  perform pg_temp.act_as(q);
  if not pg_temp.fails(format($q$select public.skip_group_repeat(%L, %L)$q$, rp1, m)) then raise exception 'FAIL a month that is done was skipped'; end if;
  if not pg_temp.fails(format($q$select public.skip_group_repeat(%L, %L)$q$, rp1, far)) then raise exception 'FAIL a month far ahead was skipped'; end if;
  perform public.skip_group_repeat(rp1, nxt);
  if (select done_through <> nxt or change <> 'skip' or change_month <> nxt or changed_by <> q::uuid from public.group_repeats where id = rp1) then
    raise exception 'FAIL a skip was not stored with its month and who did it'; end if;

  -- changing: the people in it, checked like an expense, and the months already logged keep their expenses
  perform pg_temp.act_as(r);
  if pg_temp.code(format($q$select public.edit_group_repeat(%L, 19800, 1, %L::jsonb)$q$, rp1, jsonb_build_object(p, 11000, q, 8800))) <> '42501' then raise exception 'FAIL someone not in the repeat changed it'; end if;
  perform pg_temp.act_as(q);
  if pg_temp.code(format($q$select public.edit_group_repeat(%L, 18000, 1, %L::jsonb)$q$, rp1, jsonb_build_object(p, 10000, r, 8000))) <> '42501' then
    raise exception 'FAIL someone moved their share onto another member and stepped out of the repeat'; end if;
  if not pg_temp.fails(format($q$select public.edit_group_repeat(%L, 19800, 1, %L::jsonb)$q$, rp1, jsonb_build_object(p, 11000, q, 8000))) then raise exception 'FAIL a change whose shares do not add up was saved'; end if;
  if not pg_temp.fails(format($q$select public.edit_group_repeat(%L, 19800, 0, %L::jsonb)$q$, rp1, jsonb_build_object(p, 11000, q, 8800))) then raise exception 'FAIL a repeat was moved to day 0'; end if;
  if not pg_temp.fails(format($q$select public.edit_group_repeat(%L, 19800, 1, %L::jsonb)$q$, rp1, jsonb_build_object(p, 11000, s, 8800))) then raise exception 'FAIL a change gave a share to a stranger'; end if;
  perform public.edit_group_repeat(rp1, 19800, 5, jsonb_build_object(p, 11000, q, 8800));
  if (select amount <> 19800 or day <> 5 or change <> 'edit' or changed_by <> q::uuid or done_through <> nxt from public.group_repeats where id = rp1) then
    raise exception 'FAIL a change was not stored with who made it'; end if;
  if (select amount from public.entries where id = e1) <> 15500 then raise exception 'FAIL changing a repeat changed a month already logged'; end if;

  -- a closed trip takes no logged month and no new repeat; a refused log leaves the month open
  perform pg_temp.act_as(p);
  gt := public.create_group('Hills', 'trip', 'Pia');
  select i.code into tcode from public.group_invites i where i.group_id = gt;
  perform pg_temp.act_as(q); perform public.join_group(tcode, 'Qadir');
  perform pg_temp.act_as(p);
  perform public.add_group_repeat(rp3, gt, 'Stay', '', 1000, 1, p::uuid, half, e5, last_month_end);
  perform public.set_group_closed(gt, true);
  if not pg_temp.fails(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp3, m, e6)) then raise exception 'FAIL a repeat logged a month into a closed trip'; end if;
  if (select done_through from public.group_repeats where id = rp3) <> to_char(last_month_end, 'YYYY-MM') then raise exception 'FAIL a refused log marked the month done'; end if;
  if not pg_temp.fails(format(add_q, gen_random_uuid(), gt, 1000, p, half, gen_random_uuid(), today)) then raise exception 'FAIL a repeat was set up in a closed trip'; end if;

  -- stopping: the people in it; it takes no more changes; the months already logged stay
  perform pg_temp.act_as(r);
  if not pg_temp.fails(format($q$select public.stop_group_repeat(%L)$q$, rp1)) then raise exception 'FAIL someone not in the repeat stopped it'; end if;
  perform pg_temp.act_as(p);
  perform public.stop_group_repeat(rp1);
  if (select stopped_at is null or change <> 'stop' or changed_by <> p::uuid from public.group_repeats where id = rp1) then raise exception 'FAIL stopping was not stored with who did it'; end if;
  if not pg_temp.fails(format($q$select public.edit_group_repeat(%L, 19800, 1, %L::jsonb)$q$, rp1, jsonb_build_object(p, 11000, q, 8800))) then raise exception 'FAIL a stopped repeat was changed'; end if;
  if (select count(*) from public.entries where repeat_id = rp1 and deleted_at is null) <> 1 then raise exception 'FAIL stopping a repeat removed a month already logged'; end if;
  -- stopped with this month still open: log and skip are refused because it is stopped, nothing else
  perform public.add_group_repeat(rp4, g, 'Maid', '', 3000, 1, p::uuid, jsonb_build_object(p, 1500, q, 1500), gen_random_uuid(), last_month_end);
  perform public.stop_group_repeat(rp4);
  perform pg_temp.act_as(q);
  if pg_temp.code(format($q$select public.log_group_repeat(%L, %L, gen_random_uuid())$q$, rp4, m)) <> '22023' then raise exception 'FAIL a stopped repeat was logged'; end if;
  if pg_temp.code(format($q$select public.skip_group_repeat(%L, %L)$q$, rp4, m)) <> '22023' then raise exception 'FAIL a stopped repeat was skipped'; end if;
  if (select done_through from public.group_repeats where id = rp4) <> to_char(last_month_end, 'YYYY-MM') then raise exception 'FAIL a stopped repeat''s month changed'; end if;
  -- a repeat whose people have all left the group can still be stopped by an admin of the group (P made R an admin of Flat 302)
  perform pg_temp.act_as(p);
  perform public.make_admin(g, r::uuid);
  perform pg_temp.act_as(r);
  c := pg_temp.code(format($q$select public.stop_group_repeat(%L)$q$, rp5));
  if c <> '' or (select stopped_at is null from public.group_repeats where id = rp5) then
    raise exception 'FAIL an admin could not stop a repeat (%)', c; end if;
  if pg_temp.code(format($q$select public.skip_group_repeat(%L, %L)$q$, rp6, m)) <> '42501' then raise exception 'FAIL an admin who is not in a repeat skipped it'; end if;
  perform pg_temp.act_as(p);

  -- at most 20 repeats at a time in a group (filled up to 20 from what is already going)
  for i in 1..(20 - (select count(*) from public.group_repeats where group_id = g and stopped_at is null))::int loop
    perform public.add_group_repeat(gen_random_uuid(), g, 'Bill ' || i, '', 100, 1, p::uuid, jsonb_build_object(p, 50, q, 50), gen_random_uuid(), today);
  end loop;
  if (select count(*) from public.group_repeats where group_id = g and stopped_at is null) <> 20 then raise exception 'FAIL the test did not reach 20 repeats'; end if;
  if pg_temp.code(format(add_q, gen_random_uuid(), g, 18000, p, split, gen_random_uuid(), today)) <> '53400' then raise exception 'FAIL a group got a 21st repeat'; end if;
  -- and at most 200 rows in a group, stopped ones included
  g3 := public.create_group('Flat 12', 'flatmates', 'Pia');
  reset role;
  insert into public.group_repeats (id, group_id, category, amount, day, paid_by, shares, done_through, created_by, stopped_at, change)
    select gen_random_uuid(), g3, 'Old ' || gs.k, 100, 1, p::uuid, jsonb_build_object(p, 100), m, p::uuid, now(), 'stop' from generate_series(1, 200) as gs(k);
  perform pg_temp.act_as(p);
  if pg_temp.code(format($q$select public.add_group_repeat(gen_random_uuid(), %L, 'Rent', '', 100, 1, %L, %L::jsonb, gen_random_uuid(), %L)$q$, g3, p, jsonb_build_object(p, 100), today)) <> '53400' then
    raise exception 'FAIL a group with 200 repeats got another'; end if;
  if pg_temp.code(format($q$select public.add_group_repeat(gen_random_uuid(), %L, 'Rent', '', 100, 1, %L, %L::jsonb, gen_random_uuid(), '1999-12-01')$q$, g2, p, jsonb_build_object(p, 50, q, 50))) <> '22023' then
    raise exception 'FAIL a repeat started before the year 2000'; end if;

  -- anonymous visitors and tokens without a user get nothing
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select 1 from public.group_repeats') then raise exception 'FAIL anon could read group_repeats'; end if;
  if not pg_temp.fails(format($q$select public.log_group_repeat(%L, %L, %L)$q$, rp2, m, e6)) then raise exception 'FAIL anon logged a repeat'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if pg_temp.n('select 1 from public.group_repeats') <> 0 then raise exception 'FAIL a token without a user id can read repeats'; end if;
  if not pg_temp.fails(format($q$select public.skip_group_repeat(%L, %L)$q$, rp2, nxt)) then raise exception 'FAIL a token without a user id skipped a repeat'; end if;
  reset role;
  raise notice 'PASS repeats in a group: the people in it set up, log, skip, change and stop it; a month counts once; the expense link is fixed; members read, nobody writes the table';

end $$;

-- ---------------------------------------------------------------------------------
-- version 2.4: which card a payment is on (card_links): each account reads and writes only its own rows
-- ---------------------------------------------------------------------------------
do $$
declare
  a text := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b text := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  pay uuid := gen_random_uuid(); -- a payment both accounts keep something about
  card_a uuid := gen_random_uuid();
  stamp timestamptz;
begin
  reset role;
  -- structure
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'card_links') <> 3 then raise exception 'FAIL card_links should have exactly three policies'; end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'card_links' and (roles <> '{authenticated}' or cmd not in ('SELECT', 'INSERT', 'UPDATE')
       or coalesce(qual, with_check) not like '%owner_id = ( SELECT auth.uid()%')) then raise exception 'FAIL a card_links policy is not for the owner alone'; end if;
  if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.card_links'::regclass) then raise exception 'FAIL row level security is not on and forced for card_links'; end if;
  if has_table_privilege('anon', 'public.card_links', 'select, insert, update, delete') or has_table_privilege('authenticated', 'public.card_links', 'delete')
     or has_table_privilege('authenticated', 'public.card_links', 'truncate') then raise exception 'FAIL card_links has a grant it should not have'; end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.card_links'::regclass and not tgisinternal and tgenabled = 'O') <> 3 then raise exception 'FAIL card_links should have its three triggers'; end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.card_links'::regclass and contype = 'f' and confrelid <> 'auth.users'::regclass) then
    raise exception 'FAIL card_links must not point at other tables'; end if;
  if has_function_privilege('authenticated', 'public.enforce_card_links_cap()', 'execute') then raise exception 'FAIL the cap function can be called'; end if;

  -- the owner writes and reads their own
  perform pg_temp.act_as(a);
  insert into public.card_links (id, how, card, amount, day, updated_at) values (pay, 'Card', card_a, 1200.50, '2026-12-05', '2026-12-05T10:00:00Z');
  if pg_temp.n('select 1 from public.card_links') <> 1 then raise exception 'FAIL the owner cannot read their card row'; end if;
  if (select owner_id from public.card_links) <> a::uuid then raise exception 'FAIL a card row has the wrong owner'; end if;
  select synced_at into stamp from public.card_links;
  if stamp < now() - interval '1 minute' then raise exception 'FAIL synced_at is not the server''s'; end if;

  -- another account: sees nothing, can change nothing, and can keep its own row for the very same payment
  perform pg_temp.act_as(b);
  if pg_temp.n('select 1 from public.card_links') <> 0 then raise exception 'FAIL another account can read a card row'; end if;
  update public.card_links set card = gen_random_uuid();
  if not pg_temp.fails('delete from public.card_links') then raise exception 'FAIL a card row could be deleted'; end if;
  if not pg_temp.fails(format($q$insert into public.card_links (owner_id, id) values (%L, gen_random_uuid())$q$, a)) then raise exception 'FAIL a card row was written for another account'; end if;
  if not pg_temp.fails(format($q$insert into public.card_links (owner_id, id, card) values (%L, %L, gen_random_uuid()) on conflict (owner_id, id) do update set card = excluded.card$q$, a, pay)) then
    raise exception 'FAIL an upsert wrote over another account''s card row'; end if;
  insert into public.card_links (id, how, updated_at) values (pay, 'UPI', '2026-12-05T11:00:00Z');
  if pg_temp.n('select 1 from public.card_links') <> 1 then raise exception 'FAIL an account cannot keep its own row for a payment another account has one for'; end if;
  if not pg_temp.fails(format($q$update public.card_links set owner_id = %L$q$, a)) then raise exception 'FAIL a card row was given away'; end if;

  perform pg_temp.act_as(a);
  if (select card from public.card_links) <> card_a then raise exception 'FAIL another account changed a card row'; end if;
  -- the latest edit wins; an equal one may be sent again; an upsert works as the app sends it
  update public.card_links set how = 'Cash', updated_at = '2026-12-05T09:00:00Z';
  if (select how from public.card_links) <> 'Card' then raise exception 'FAIL an older edit overwrote a newer card row'; end if;
  insert into public.card_links (owner_id, id, how, card, to_card, bill, ahead, amount, day, updated_at)
    values (a::uuid, pay, null, null, card_a, '2026-12-25', true, null, null, '2026-12-06T10:00:00Z')
    on conflict (owner_id, id) do update set how = excluded.how, card = excluded.card, to_card = excluded.to_card, bill = excluded.bill, ahead = excluded.ahead, amount = excluded.amount, day = excluded.day, updated_at = excluded.updated_at;
  if (select how is not null or card is not null or to_card <> card_a or bill <> '2026-12-25' or not ahead or amount is not null or day is not null from public.card_links) then
    raise exception 'FAIL an upsert did not store the newer card row'; end if;
  -- what is kept is bounded and well formed
  if not pg_temp.fails($q$insert into public.card_links (id, how) values (gen_random_uuid(), 'Cheque')$q$) then raise exception 'FAIL an unknown way of paying was accepted'; end if;
  if not pg_temp.fails($q$insert into public.card_links (id, amount, day) values (gen_random_uuid(), -1, '2026-12-05')$q$) then raise exception 'FAIL an amount below zero was accepted'; end if;
  if not pg_temp.fails($q$insert into public.card_links (id, amount) values (gen_random_uuid(), 5)$q$) then raise exception 'FAIL an amount without its day was accepted'; end if;
  if not pg_temp.fails($q$insert into public.card_links (id, bill) values (gen_random_uuid(), '1999-12-31')$q$) then raise exception 'FAIL a day before the year 2000 was accepted'; end if;

  -- the cap: 20,000 rows, then no new ones; the rows there can still be changed
  reset role;
  perform set_config('request.jwt.claims', '', true);
  alter table public.card_links disable trigger card_links_cap;
  insert into public.card_links (owner_id, id) select a::uuid, gen_random_uuid() from generate_series(1, 19999);
  alter table public.card_links enable trigger card_links_cap;
  perform pg_temp.act_as(a);
  if pg_temp.code('insert into public.card_links (id) values (gen_random_uuid())') <> '53400' then raise exception 'FAIL an account got more than 20,000 card rows'; end if;
  insert into public.card_links (id, how, updated_at) values (pay, 'Other', '2026-12-07T10:00:00Z') on conflict (owner_id, id) do update set how = excluded.how, updated_at = excluded.updated_at;
  if (select how from public.card_links where id = pay) is distinct from 'Other' then raise exception 'FAIL a full account could not change a card row'; end if;
  perform pg_temp.act_as(b);
  insert into public.card_links (id) values (gen_random_uuid()); -- one account's rows do not count for another

  -- anonymous visitors and tokens without a user get nothing
  perform pg_temp.act_as(null);
  if not pg_temp.fails('select 1 from public.card_links') then raise exception 'FAIL anon could read card_links'; end if;
  if not pg_temp.fails('insert into public.card_links (id) values (gen_random_uuid())') then raise exception 'FAIL anon could write card_links'; end if;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  set local role authenticated;
  if pg_temp.n('select 1 from public.card_links') <> 0 then raise exception 'FAIL a token without a user id can read card rows'; end if;
  if not pg_temp.fails('insert into public.card_links (id) values (gen_random_uuid())') then raise exception 'FAIL a token without a user id wrote a card row'; end if;
  reset role;
  raise notice 'PASS card rows: each account reads and writes only its own; the latest edit wins; capped; no deletes; nothing points at the payment';

  -- =========================================================================
  -- Backroom, phase 1: the admin dashboard's count
  -- =========================================================================
  declare
    adm   constant text := 'adadadad-0000-4000-8000-000000000001';
    fac   constant text := 'adadadad-0000-4000-8000-0000000000f1';
    fac2  constant text := 'adadadad-0000-4000-8000-0000000000f2';
    s_ok  constant text := 'adadadad-0000-4000-8000-0000000000a1';
    s_l1  constant text := 'adadadad-0000-4000-8000-0000000000a2';
    s_old constant text := 'adadadad-0000-4000-8000-0000000000a3';
    s_app constant text := 'adadadad-0000-4000-8000-0000000000a4';
    s_nof constant text := 'adadadad-0000-4000-8000-0000000000a5';
    s_b   constant text := 'adadadad-0000-4000-8000-0000000000a6';
    app   constant text := 'adadadad-0000-4000-8000-0000000000c1';
    s_rl1 constant text := 'adadadad-0000-4000-8000-0000000000a7';
    entry_points constant text[] := array['admin_overview()', 'admin_new_per_week()', 'admin_system()'];
    inner_fns    constant text[] := array['admin_gate()', 'admin_counted_accounts()'];
    fn text;
    bad text;
    r record;
  begin
    reset role;
    perform set_config('request.jwt.claims', '', true);
    -- structure: the table is locked, the helpers are internal, the entry points are for signed-in callers only
    if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.super_admins'::regclass) then
      raise exception 'FAIL row-level security is not enabled and forced on super_admins'; end if;
    if has_table_privilege('anon', 'public.super_admins', 'SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege('authenticated', 'public.super_admins', 'SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'FAIL super_admins can be reached directly'; end if;
    foreach fn in array entry_points || inner_fns loop
      if has_function_privilege('anon', ('public.' || fn)::regprocedure, 'EXECUTE') or has_function_privilege('public', ('public.' || fn)::regprocedure, 'EXECUTE') then
        raise exception 'FAIL anon or public can execute %', fn; end if;
      if not (select prosecdef and exists (select 1 from unnest(proconfig) cfg where cfg = 'search_path=""') from pg_proc where oid = ('public.' || fn)::regprocedure) then
        raise exception 'FAIL % must be security definer with an empty search_path', fn; end if;
    end loop;
    foreach fn in array entry_points loop
      if not has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then raise exception 'FAIL authenticated cannot call %', fn; end if;
      if (select provolatile from pg_proc where oid = ('public.' || fn)::regprocedure) <> 'v' then raise exception 'FAIL % must be volatile', fn; end if;
    end loop;
    foreach fn in array inner_fns loop
      if has_function_privilege('authenticated', ('public.' || fn)::regprocedure, 'EXECUTE') then raise exception 'FAIL authenticated can call the internal %', fn; end if;
    end loop;
    select string_agg(p.proname, ', ') into bad from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%'
       and p.proname not in ('admin_overview', 'admin_new_per_week', 'admin_system', 'admin_gate', 'admin_counted_accounts');
    if bad is not null then raise exception 'FAIL an admin function is not on this test''s list: % (add it here, with its refusals)', bad; end if;
    select string_agg(p.proname || '.' || col, ', ') into bad from pg_proc p, unnest(p.proargnames) col
     where p.pronamespace = 'public'::regnamespace and p.proname like 'admin\_%'
       and col in ('owner_id', 'user_id', 'email', 'id', 'amount', 'note', 'category', 'session_id');
    if bad is not null then raise exception 'FAIL an admin function returns an account, an email or money: %', bad; end if;
    raise notice 'PASS admin: super_admins locked; the gate and helpers internal; three entry points, volatile, definer, empty search_path; nothing per person';

    -- the live row, if any, is taken out for these tests; the rollback at the end puts it back
    delete from public.super_admins;
    insert into auth.users (id, created_at) values (adm::uuid, now() - interval '30 days');
    insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values (fac::uuid, adm::uuid, 'totp', 'verified', now(), now());
    insert into auth.sessions (id, user_id, created_at, updated_at, aal, factor_id, oauth_client_id) values
      (s_ok::uuid,  adm::uuid, now(), now(), 'aal2', fac::uuid, null),
      (s_l1::uuid,  adm::uuid, now(), now(), 'aal1', null, null),
      (s_old::uuid, adm::uuid, now() - interval '3 hours', now(), 'aal2', fac::uuid, null),
      (s_nof::uuid, adm::uuid, now(), now(), 'aal2', null, null),
      (s_b::uuid,   b::uuid,   now(), now(), 'aal2', null, null),
      (s_rl1::uuid, adm::uuid, now(), now(), 'aal1', fac::uuid, null);  -- the pinned authenticator on the row, but level 1
    -- an OAuth app's session (the tables of OAuth apps differ between versions of Supabase: if one cannot be made here, say so)
    begin
      execute format('insert into auth.oauth_clients (id, registration_type, redirect_uris, grant_types, token_endpoint_auth_method) values (%L, %L, %L, %L, %L)',
        app, (select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typnamespace = 'auth'::regnamespace and t.typname = 'oauth_registration_type' order by e.enumsortorder limit 1),
        'https://example.test/callback', 'authorization_code', 'none');
      execute format('insert into auth.sessions (id, user_id, created_at, updated_at, aal, factor_id, oauth_client_id) values (%L, %L, now(), now(), %L, %L, %L)', s_app, adm, 'aal2', fac, app);
    exception when others then
      raise notice 'NOTE an OAuth app''s session could not be made here (%); that case only checks a session that does not exist', sqlerrm;
    end;
    insert into public.super_admins (user_id, factor_id) values (adm::uuid, fac::uuid);

    -- every entry point, as each caller; the same refusal for all but the one allowed case
    for r in select * from (values
        (adm, s_ok,  'aal2', false, 'the admin, level 2, fresh, pinned'),
        (null, null, null,   true,  'anonymous'),
        (b,   s_b,   'aal2', true,  'another account at level 2'),
        (adm, s_l1,  'aal1', true,  'the admin at level 1'),
        (adm, s_rl1, 'aal2', true,  'level 2 in the token, level 1 in the row'),
        (adm, s_ok,  null,   true,  'no level in the token'),
        (adm, null,  'aal2', true,  'no session in the token'),
        (adm, 'x',   'aal2', true,  'a session id that is not an id'),
        (adm, s_b,   'aal2', true,  'somebody else''s session'),
        (adm, s_old, 'aal2', true,  'a session of 3 hours'),
        (adm, s_app, 'aal2', true,  'an OAuth app''s session'),
        (adm, s_nof, 'aal2', true,  'level 2 with no authenticator on the row'),
        (adm, 'adadadad-0000-4000-8000-0000000000a9', 'aal2', true, 'a signed-out session')
      ) as t(sub, sid, aal, refused, label) loop
      if r.sub is null then
        perform pg_temp.act_as(null);
      else
        perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', r.sub, 'role', 'authenticated', 'session_id', r.sid, 'aal', r.aal))::text, true);
        set local role authenticated;
      end if;
      foreach fn in array entry_points loop
        if r.refused and pg_temp.code('select * from public.' || fn) <> '42501' then raise exception 'FAIL % was not refused by %', r.label, fn; end if;
        if not r.refused and pg_temp.code('select * from public.' || fn) <> '' then raise exception 'FAIL % was refused by %', r.label, fn; end if;
      end loop;
      reset role;
    end loop;
    -- what changes on the account itself
    for r in select * from (values
        ('insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values (''' || fac2 || ''', ''' || adm || ''', ''totp'', ''unverified'', now(), now())',
         'delete from auth.mfa_factors where id = ''' || fac2 || '''', 'a second authenticator, not even verified'),
        ('update auth.mfa_factors set status = ''unverified'' where id = ''' || fac || '''', 'update auth.mfa_factors set status = ''verified'' where id = ''' || fac || '''', 'the pinned authenticator no longer verified'),
        ('update auth.users set banned_until = now() + interval ''1 day'' where id = ''' || adm || '''', 'update auth.users set banned_until = null where id = ''' || adm || '''', 'the admin banned'),
        ('delete from public.super_admins', 'insert into public.super_admins (user_id, factor_id) values (''' || adm || ''', ''' || fac || ''')', 'the row taken out of super_admins')
      ) as t(change, undo, label) loop
      execute r.change;
      perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated', 'session_id', s_ok, 'aal', 'aal2')::text, true);
      set local role authenticated;
      if pg_temp.code('select * from public.admin_overview()') <> '42501' then raise exception 'FAIL % was not refused', r.label; end if;
      reset role;
      execute r.undo;
    end loop;
    raise notice 'PASS admin gate: only the admin at level 2, fresh, pinned, with one authenticator; 16 other cases refused with the same error';

    -- the count itself: the admin and anonymous accounts are never in it; a payment is one yes per account
    perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated', 'session_id', s_ok, 'aal', 'aal2')::text, true);
    set local role authenticated;
    select * into r from public.admin_overview();
    reset role;
    if r.accounts <> (select count(*) from auth.users u where u.deleted_at is null and not coalesce(u.is_anonymous, false) and u.id <> adm::uuid) then
      raise exception 'FAIL the count of accounts (% ) includes the admin or anonymous accounts', r.accounts; end if;
    if r.with_payment <> (select count(distinct e.owner_id) from public.entries e join auth.users u on u.id = e.owner_id where not coalesce(u.is_anonymous, false) and u.id <> adm::uuid) then
      raise exception 'FAIL saved a first payment: %', r.with_payment; end if;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated', 'session_id', s_ok, 'aal', 'aal2')::text, true);
    set local role authenticated;
    if (select count(*) from public.admin_new_per_week()) <> 12 then raise exception 'FAIL new per week has not 12 weeks'; end if;
    if pg_temp.code('select 1 from public.super_admins') = '' then raise exception 'FAIL the admin can read super_admins directly'; end if;
    reset role;
    raise notice 'PASS admin count: the admin and anonymous accounts left out; 12 weeks; the table itself out of reach';
  end;

  raise notice 'ALL ACCESS TESTS PASSED';
end $$;

rollback;

-- Reached only when every check above passed: any failed check raises an error and stops the run before this line.
select 'ALL ACCESS TESTS PASSED' as result;
