-- =====================================================================
-- FuelOS — per-station section switches + USD plans
-- (migrations 20261202140638 … 20261202145903; spec 2026-12-02-plan-feature-switches-design.md)
--   psql -X -q -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/97_feature_switches_test.sql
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
-- the sections (feature names) a platform admin turns on for the station, as one call
create function pg_temp.sections(p_station uuid, p_features text) returns text language plpgsql as $$
declare r text[];
begin
  perform pg_temp.as_user('11111111-0000-4000-8000-000000000007');
  r := admin_set_station_features(p_station, p_features::text[]);
  return array_to_string(r, ',');
end $$;

select id as station, organization_id as org from stations where name = 'محطة النور' \gset
select '11111111-0000-4000-8000-000000000001' as owner, '11111111-0000-4000-8000-000000000002' as acct,
       '11111111-0000-4000-8000-000000000003' as mgr,   '11111111-0000-4000-8000-000000000004' as khaled,
       '11111111-0000-4000-8000-000000000005' as mohamad, '11111111-0000-4000-8000-000000000006' as rana,
       '11111111-0000-4000-8000-000000000007' as admin \gset
select '{publish,offers,sales,inventory,debts,accounting,reports,loyalty}' as everything \gset

-- =====================================================================
-- 1. Plans in USD, and what the rollout left behind
-- =====================================================================
reset role;
select pg_temp.ok((select count(*) = 3 and bool_and(currency = 'USD') from plans where is_active), 'three active plans, all priced in USD');
select pg_temp.ok((select monthly_price = 0 from plans where code = 'free'), 'the free plan costs 0');
select pg_temp.ok((select count(*) = 3 from plans where not is_active and currency = 'SYP'), 'the three old plans are kept but retired, in SYP');
select pg_temp.ok((select count(*) = 8 from station_features where station_id = :'station' and enabled), 'the demo station has every section on (nothing changes at rollout)');
select pg_temp.ok((select enabled from organization_features where organization_id = :'org' and feature = 'multi_station'), 'and multi_station on');
select pg_temp.ok((select array_to_string(features, ',') = 'publish,offers' from plans where code = 'free'), 'the free plan suggests publish + offers');

-- =====================================================================
-- 2. Only platform admins change switches; dependencies; audit
-- =====================================================================
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select admin_set_station_features(%L, %L)', :'station', '{publish}'), '42501', 'an owner cannot change his own sections');
select pg_temp.throws(format('select admin_set_multi_station(%L, false)', :'station'), '42501', 'nor the multi-station switch');
select pg_temp.throws(format('select admin_station_features(%L)', :'station'), '42501', 'nor read the admin view');
select pg_temp.as_user(:'khaled');
select pg_temp.throws(format('select admin_set_station_features(%L, %L)', :'station', '{publish}'), '42501', 'an attendant cannot');
select pg_temp.as_user(:'admin');
select pg_temp.throws(format('select admin_set_station_features(%L, %L)', :'station', '{publish,debts}'), 'FUELOS_FEATURE_DEPENDENCY', 'debts without sales is refused');
select pg_temp.throws(format('select admin_set_station_features(%L, %L)', :'station', '{publish,accounting}'), 'FUELOS_FEATURE_DEPENDENCY', 'accounting without sales is refused');
select pg_temp.throws(format('select admin_set_station_features(%L, %L)', :'station', '{publish,reports}'), 'FUELOS_FEATURE_DEPENDENCY', 'reports without sales is refused');
select pg_temp.ok(pg_temp.sections(:'station', '{publish,offers,sales,inventory,debts,loyalty}') = 'publish,offers,sales,inventory,debts,loyalty', 'a platform admin switches accounting + reports off');
reset role;
select pg_temp.ok((select count(*) = 2 from audit_log where entity = 'station_features' and station_id = :'station'), 'one audit row per switch that changed');
select pg_temp.ok((select count(*) = 6 from station_features where station_id = :'station' and enabled), 'six sections are on');
select pg_temp.as_user(:'admin');
select pg_temp.ok((admin_station_features(:'station') -> 'plan' ->> 'currency') in ('USD', 'SYP') and admin_station_features(:'station') ? 'suggested', 'the admin view lists the plan and the suggested sections');
select pg_temp.as_user(:'owner');
select pg_temp.ok(my_station_features(:'station') = array['publish','offers','sales','inventory','debts','loyalty', 'multi_station'], 'the owner reads his own switches (organization switch included)');

-- =====================================================================
-- 3. Accounting off while sales is on: locked for the owner, but the books keep filling
-- =====================================================================
select pg_temp.ok((select count(*) = 0 from journal_entries) and (select count(*) = 0 from accounts) and (select count(*) = 0 from expenses), 'accounting off: the owner sees no journal, accounts or expenses');
select pg_temp.throws(format('select open_next_period(%L)', :'station'), 'FUELOS_FEATURE_DISABLED', 'accounting off: open_next_period is refused');
select pg_temp.ok((select count(*) > 0 from shifts where station_id = :'station'), 'sales on: the owner still reads shifts');
reset role;
select count(*) as je0 from journal_entries where station_id = :'station' \gset
select id as pump from pumps where station_id = :'station' and is_active
   and not exists (select 1 from shift_legs l where l.pump_id = pumps.id and l.ended_at is null) order by number limit 1 \gset
select jsonb_agg(jsonb_build_object('nozzle_id', n.id, 'opening_reading', n.last_reading)) as opening from nozzles n where n.pump_id = :'pump' and n.is_active \gset
select jsonb_agg(jsonb_build_object('nozzle_id', n.id, 'closing_reading', n.last_reading + 10)) as closing from nozzles n where n.pump_id = :'pump' and n.is_active \gset
select id as nozzle from nozzles where pump_id = :'pump' and is_active order by label limit 1 \gset
select id as company from company_accounts where station_id = :'station' limit 1 \gset
select gen_random_uuid() as sh, gen_random_uuid() as leg \gset
select pg_temp.as_user(:'mohamad');
select open_shift(:'sh', :'leg', :'pump', 0, :'opening'::jsonb) = :'sh'::uuid as opened \gset
select pg_temp.ok(:'opened', 'an attendant opens a shift (sales on)');
select (record_sale(gen_random_uuid(), :'sh', :'leg', :'nozzle', 10, 1, 'cash') ->> 'status') = 'recorded' as sold \gset
select pg_temp.ok(:'sold', 'and sells for cash');
select submit_shift(:'sh', :'closing'::jsonb, 0, 'test') is not null as submitted \gset
select pg_temp.ok(:'submitted', 'and submits it');
reset role;
select id as req from approval_requests where ref_id = :'sh' and status = 'pending' \gset
select pg_temp.as_user(:'owner');
select decide_approval(:'req', true, null, null);
reset role;
select count(*) as je1 from journal_entries where station_id = :'station' \gset
select pg_temp.ok(:'je1'::int > :'je0'::int, 'accounting off: approving a shift still posts its entries (the ledger stays complete)');
select pg_temp.as_user(:'owner');
select reopen_shift(:'sh', 'test reopen');
reset role;
select count(*) as je2 from journal_entries where station_id = :'station' \gset
select pg_temp.ok(:'je2'::int > :'je1'::int, 'accounting off: reopening a shift still reverses its entries');

-- =====================================================================
-- 4. Sales off: the open shift can be closed and queued work still syncs; nothing new starts
-- =====================================================================
select pg_temp.as_user(:'owner');
select issue_device_credential(:'station', 'dev-roster') as secret \gset
select set_member_pin(:'station', :'mohamad', '4821');
select set_member_pin(:'station', :'mgr', '4822');
select set_member_pin(:'station', :'khaled', '4823');
reset role;
select pg_temp.ok((device_roster('dev-roster', :'secret') ->> 'ok')::boolean and (device_roster('dev-roster', :'secret') ->> 'sales_enabled')::boolean,
                  'sales on: the device roster is served and flagged sales_enabled');
select pg_temp.ok(jsonb_array_length(device_roster('dev-roster', :'secret') -> 'members') >= 3, 'and lists every PIN-enabled worker');
select pg_temp.ok(pg_temp.sections(:'station', '{publish,offers,inventory,loyalty}') = 'publish,offers,inventory,loyalty', 'a platform admin switches sales (and its dependents) off');
select pg_temp.as_user(:'mohamad');
select pg_temp.ok((select count(*) = 1 from shifts where id = :'sh'), 'the attendant still sees his own open shift');
select (record_sale(gen_random_uuid(), :'sh', :'leg', :'nozzle', 5, 1, 'cash') ->> 'status') = 'recorded' as sold2 \gset
select pg_temp.ok(:'sold2', 'and keeps selling for cash');
select pg_temp.throws(format('select record_sale(gen_random_uuid(), %L, %L, %L, 1, 1, ''credit'', p_company => %L, p_client_created_at => now())', :'sh', :'leg', :'nozzle', :'company'),
                      'FUELOS_FEATURE_DISABLED', 'a credit sale made now is refused (debts off)');
select (record_sale(gen_random_uuid(), :'sh', :'leg', :'nozzle', 1, 1, 'credit', p_company => :'company', p_client_created_at => now() - interval '1 hour') ->> 'status') is not null as synced \gset
select pg_temp.ok(:'synced', 'a credit sale the device recorded before the switch-off still syncs');
select submit_shift(:'sh', :'closing'::jsonb, 0, 'test') is not null as closed \gset
select pg_temp.ok(:'closed', 'the open shift can still be closed');
reset role;
select jsonb_agg(jsonb_build_object('nozzle_id', n.id, 'opening_reading', n.last_reading)) as opening2 from nozzles n where n.pump_id = :'pump' and n.is_active \gset
select pg_temp.as_user(:'mgr');
select pg_temp.throws(format('select open_shift(gen_random_uuid(), gen_random_uuid(), %L, 0, %L::jsonb)', :'pump', :'opening2'), 'FUELOS_FEATURE_DISABLED', 'a new shift is refused (sales off)');
select open_shift(gen_random_uuid(), gen_random_uuid(), :'pump', 0, :'opening2'::jsonb, p_client_created_at => now() - interval '1 hour') is not null as offline \gset
select pg_temp.ok(:'offline', 'a shift the device opened before the switch-off still syncs');
select pg_temp.as_user(:'owner');
select pg_temp.ok((select count(*) = 0 from shifts where station_id = :'station') and (select count(*) = 0 from sales where station_id = :'station')
                  and (select count(*) = 0 from invoices where station_id = :'station'), 'the owner no longer sees shifts, sales or invoices');
select pg_temp.throws(format('select pump_board(%L)', :'station'), 'FUELOS_FEATURE_DISABLED', 'nor the pump board');
select pg_temp.throws(format('select issue_device_credential(%L, ''dev-x'')', :'station'), 'FUELOS_FEATURE_DISABLED', 'nor issue device credentials');
reset role;
select id as req2 from approval_requests where ref_id = :'sh' and status = 'pending' \gset
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select decide_approval(%L, true, null, null)', :'req2'), 'FUELOS_FEATURE_DISABLED', 'nor decide approvals');
select pg_temp.ok((select (dashboard_summary(:'station', now() - interval '90 days', now()) ->> 'shifts_total')::int = 0), 'the dashboard shows no sales figures');
select pg_temp.ok((select count(*) > 0 from pumps where station_id = :'station'), 'equipment and settings stay readable');
reset role;
select device_roster('dev-roster', :'secret')::text as ros \gset
select pg_temp.ok((:'ros'::jsonb ->> 'ok')::boolean and (:'ros'::jsonb ->> 'sales_enabled')::boolean = false,
                  'sales off, a worker has a shift open: the roster is still served, flagged sales_enabled = false');
select pg_temp.ok((select coalesce(array_agg(x ->> 'user_id' order by x ->> 'user_id'), '{}') from jsonb_array_elements(:'ros'::jsonb -> 'members') x)
                  = (select coalesce(array_agg(sh.attendant_id::text order by sh.attendant_id::text), '{}')
                       from shifts sh where sh.station_id = :'station' and sh.status in ('open', 'reopened')),
                  'and it lists only the workers who have a shift open (so they can sign in and close it)');
select pg_temp.ok(jsonb_array_length(:'ros'::jsonb -> 'members') >= 1 and not exists (
                    select 1 from jsonb_array_elements(:'ros'::jsonb -> 'members') x where (x ->> 'user_id') = :'mohamad'),
                  'a worker with no open shift (mohamad closed his) is not listed');
savepoint no_open_shifts;
set local session_replication_role = replica;
update shifts set status = 'submitted' where station_id = :'station' and status in ('open', 'reopened');
set local session_replication_role = origin;
select pg_temp.ok((device_roster('dev-roster', :'secret') ->> 'code') = 'FUELOS_SALES_NOT_ENABLED' and not (device_roster('dev-roster', :'secret') ->> 'ok')::boolean,
                  'sales off and nobody has an open shift: the roster answers "sales not enabled" (the worker app shows its own message)');
rollback to savepoint no_open_shifts;

-- =====================================================================
-- 5. Offers, loyalty, inventory and the public side
-- =====================================================================
select pg_temp.as_user(:'owner');
select (create_station_promo(:'station', 'خصم', 'خصم نهاية الأسبوع')).id is not null as promo \gset
select pg_temp.ok(:'promo', 'offers on: the owner creates a promo');
reset role;   -- station_live_row is internal (the RPCs and the directory call it as the owner)
select pg_temp.ok((station_live_row(:'station') -> 'offer' ->> 'title') = 'خصم', 'and it is part of the public row');
select pg_temp.ok(pg_temp.sections(:'station', '{publish,inventory}') = 'publish,inventory', 'offers and loyalty switched off');
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select create_station_promo(%L, ''x'', ''y'')', :'station'), 'FUELOS_FEATURE_DISABLED', 'offers off: a new promo is refused');
select pg_temp.throws(format('select end_station_promo(%L)', :'station'), 'FUELOS_FEATURE_DISABLED', 'and ending one');
reset role;
select pg_temp.ok((station_live_row(:'station') -> 'offer') = 'null'::jsonb or (station_live_row(:'station') -> 'offer') is null, 'offers off: the public row carries no offer');
select pg_temp.as_user(:'owner');
select pg_temp.ok((select count(*) = 0 from loyalty_programs where station_id = :'station') and (select count(*) = 0 from reward_tiers where station_id = :'station')
                  and (select count(*) = 0 from loyalty_ledger where station_id = :'station'), 'loyalty off: programs, tiers and points are hidden');
select pg_temp.as_user(:'rana');
select pg_temp.ok((select count(*) = 0 from loyalty_programs where station_id = :'station'), 'loyalty off: customers do not see the program either');
select pg_temp.ok((select count(*) = 0 from offers where station_id = :'station'), 'offers off: customers do not see the offers');
select pg_temp.as_user(:'owner');
select record_fuel_delivery(:'station', (select id from tanks where station_id = :'station' limit 1), 100, 1) is not null as delivered \gset
select pg_temp.ok(:'delivered', 'inventory on: deliveries are recorded');
select pg_temp.ok(pg_temp.sections(:'station', '{offers}') = 'offers', 'publish and inventory switched off');
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select record_fuel_delivery(%L, %L, 100, 1)', :'station', (select id from tanks where station_id = :'station' limit 1)), 'FUELOS_FEATURE_DISABLED', 'inventory off: a delivery is refused');
select pg_temp.throws(format('select set_station_status(%L, true, null)', :'station'), 'FUELOS_FEATURE_DISABLED', 'publish off: the live status cannot be set');
select pg_temp.throws(format('select publish_price(%L, %L, 100)', :'station', (select id from products where station_id = :'station' limit 1)), 'FUELOS_FEATURE_DISABLED', 'publish and sales both off: prices cannot be published');
reset role;
set local role anon;
select pg_temp.ok((select count(*) = 0 from public_station_prices where station_id = :'station'), 'publish off: the price board no longer lists the station');
select pg_temp.ok((select count(*) = 0 from jsonb_array_elements(public_stations()) x where x ->> 'station_id' = :'station'), 'and neither does the station directory');
reset role;
select pg_temp.ok(pg_temp.sections(:'station', '{sales}') = 'sales', 'only sales on');
select pg_temp.as_user(:'owner');
select publish_price(:'station', (select id from products where station_id = :'station' limit 1), 100) is not null as priced \gset
select pg_temp.ok(:'priced', 'sales on, publish off: prices can still be set (the sales section needs them)');
select pg_temp.ok(pg_temp.sections(:'station', :'everything') = trim(both '{}' from :'everything'), 'everything on again');
reset role;
select pg_temp.ok((select count(*) = 1 from jsonb_array_elements(public_stations()) x where x ->> 'station_id' = :'station'), 'publish on: the station is listed again');

-- =====================================================================
-- 6. Multi-station and onboarding
-- =====================================================================
select pg_temp.as_user(:'admin');
select admin_set_multi_station(:'station', false) as multi \gset
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select create_station(%L, ''محطة ثانية'', ''SYP'')', :'org'), 'FUELOS_FEATURE_DISABLED', 'multi_station off: a second station is refused');
select pg_temp.as_user(:'admin');
select admin_set_multi_station(:'station', true);
select pg_temp.as_user(:'owner');
select create_station(:'org', 'محطة ثانية', 'SYP') as second \gset
reset role;
select pg_temp.ok((select count(*) = 8 from station_features where station_id = :'second' and enabled), 'a second station copies the first station''s sections');
insert into auth.users (id, email, created_at, updated_at) values ('11111111-0000-4000-8000-0000000000a1', 'solo@demo.fuelos.app', now(), now()), ('11111111-0000-4000-8000-0000000000a2', 'plan@demo.fuelos.app', now(), now());
select pg_temp.as_user('11111111-0000-4000-8000-0000000000a1');
select create_station(null, 'محطة جديدة', 'SYP') as solo \gset
reset role;
select pg_temp.ok((select array_to_string(array_agg(feature order by feature), ',') = 'offers,publish' from station_features where station_id = :'solo' and enabled), 'an owner who creates a new organization starts on the free set');
select pg_temp.ok((select not enabled from organization_features where organization_id = (select organization_id from stations where id = :'solo') and feature = 'multi_station'), 'with multi_station off');
select station_id as planned from admin_create_station(:'admin', '11111111-0000-4000-8000-0000000000a2', 'مالك', 'محطة مكتملة', 'شركة', 'SYP', null, (select id from plans where code = 'complete'), 14, null, null) \gset
select pg_temp.ok((select count(*) = 8 from station_features where station_id = :'planned' and enabled), 'a station onboarded on the complete plan gets all eight sections');

-- =====================================================================
-- 7. Money: payments follow the plan's currency
-- =====================================================================
select pg_temp.as_user(:'admin');
select id as sub from subscriptions where organization_id = (select organization_id from stations where id = :'planned') \gset
select record_subscription_payment(:'sub', 60, 'cash', 'test') is not null as paid \gset
reset role;
select pg_temp.ok((select currency = 'USD' and amount = 60 from subscription_payments where subscription_id = :'sub'), 'a payment on a USD plan is recorded in USD');
select pg_temp.ok((select count(*) = 1 from audit_log where entity = 'plans' or action = 'record_subscription_payment' and (after ->> 'currency') = 'USD'), 'and audited with its currency');
select pg_temp.as_user(:'owner');
select pg_temp.throws(format('select admin_set_plan_price(%L, 1)', (select id from plans where code = 'operate')), '42501', 'an owner cannot change plan prices');
select pg_temp.as_user(:'admin');
select admin_set_plan_price((select id from plans where code = 'operate'), 41);
reset role;
select pg_temp.ok((select monthly_price = 41 from plans where code = 'operate'), 'a platform admin sets a plan price');

\o
select 'PASS 97_feature_switches_test';
rollback;
