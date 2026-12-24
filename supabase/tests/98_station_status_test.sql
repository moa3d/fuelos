-- =====================================================================
-- FuelOS — platform admin sets a station's status (migration 20261203120000)
--   psql -X -q -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/98_station_status_test.sql
-- =====================================================================
\set QUIET on
\pset tuples_only on
\o /dev/null
begin;
create function pg_temp.as_user(p_user uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_user is null then '' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
  set local role authenticated;
end $$;
create function pg_temp.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin if p_cond is distinct from true then raise exception 'FAIL: %', p_label; end if; raise notice 'PASS  %', p_label; end $$;
create function pg_temp.throws(p_sql text, p_expected text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm = p_expected or sqlstate = p_expected then raise notice 'PASS  % (%)', p_label, p_expected; return; end if;
    raise exception 'FAIL: % — expected %, got % / %', p_label, p_expected, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % — expected %, but no error', p_label, p_expected;
end $$;

select id as station from stations where name = 'محطة النور' \gset
select '11111111-0000-4000-8000-000000000001' as owner, '11111111-0000-4000-8000-000000000007' as admin \gset

select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select admin_set_station_status(%L, ''suspended'')', :'station'), '42501', 'an owner cannot use the admin RPC');
select pg_temp.throws(format('update stations set status = ''suspended'' where id = %L', :'station'), '42501', 'an owner can no longer change his station''s status');
select pg_temp.throws(format('update stations set organization_id = gen_random_uuid() where id = %L', :'station'), '42501', 'nor the organization it belongs to');
update stations set address = 'عنوان جديد' where id = :'station';
select pg_temp.ok((select address = 'عنوان جديد' from stations where id = :'station'), 'but he still edits his station''s settings (address)');
select pg_temp.as_user(:'admin');
select pg_temp.throws(format('select admin_set_station_status(%L, ''closed'')', :'station'), 'FUELOS_BAD_REQUEST', 'an unknown status is refused');
select pg_temp.throws(format('select admin_set_station_status(%L, ''active'')', gen_random_uuid()), 'FUELOS_NOT_FOUND', 'an unknown station is refused');
select admin_set_station_status(:'station', 'suspended') as r1 \gset
reset role;
select pg_temp.ok(:'r1' = 'suspended' and (select status = 'suspended' from stations where id = :'station'), 'a platform admin suspends a station');
select pg_temp.ok(exists (select 1 from audit_log where entity = 'stations' and action = 'update' and entity_id = :'station'
                             and (after ->> 'status') = 'suspended' and (before ->> 'status') = 'active'), 'and the change is audited (before / after)');
select pg_temp.as_user(:'admin');
select admin_set_station_status(:'station', 'active') as r2 \gset
reset role;
select pg_temp.ok((select status = 'active' from stations where id = :'station'), 'and activates it again');
rollback;
