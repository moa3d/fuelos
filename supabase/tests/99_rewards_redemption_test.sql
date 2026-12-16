-- =====================================================================
-- FuelOS — spending loyalty points: coupon codes, redemptions, redeem_reward (migration 20261203150000;
-- spec 2026-12-03-rewards-and-offers-page-design.md)
--   psql -X -q -v ON_ERROR_STOP=1 -d <db> -f supabase/tests/99_rewards_redemption_test.sql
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
select '11111111-0000-4000-8000-000000000001' as owner, '11111111-0000-4000-8000-000000000002' as acct,
       '11111111-0000-4000-8000-000000000003' as mgr,   '11111111-0000-4000-8000-000000000004' as khaled,
       '11111111-0000-4000-8000-000000000006' as rana \gset
select gen_random_uuid() as req1, gen_random_uuid() as req2, gen_random_uuid() as req3,
       gen_random_uuid() as req4, gen_random_uuid() as req5, gen_random_uuid() as req6, gen_random_uuid() as req7 \gset

-- ---------- fixtures: three live tiers, one hidden, rana with exactly 120 points ----------
reset role;
-- the ledger is append-only: top up (or trim) to exactly 120 whatever the seed left
select 120 - coalesce(sum(points), 0) as adjust from loyalty_ledger where customer_id = :'rana' and station_id = :'station' \gset
insert into loyalty_ledger (customer_id, station_id, points, reason) select :'rana', :'station', :adjust, 'اختبار' where :adjust <> 0;
insert into reward_tiers (station_id, points_threshold, title) values
  (:'station', 20,  'قهوة مجانية'), (:'station', 50, 'لتر مجاني'), (:'station', 200, 'غسيل سيارة');
insert into reward_tiers (station_id, points_threshold, title, is_active) values (:'station', 10, 'مخفية', false);
select id as tc from reward_tiers where station_id = :'station' and title = 'قهوة مجانية' \gset
select id as tl from reward_tiers where station_id = :'station' and title = 'لتر مجاني' \gset
select id as tw from reward_tiers where station_id = :'station' and title = 'غسيل سيارة' \gset
select id as tx from reward_tiers where station_id = :'station' and title = 'مخفية' \gset
select qr_token as token from customers where id = :'rana' \gset
-- a second customer and a second station with its own tier
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '11111111-0000-4000-8000-0000000000aa', 'authenticated', 'authenticated', 'saad@test.fuelos.app', now(), now());
insert into customers (id, full_name, phone) values ('11111111-0000-4000-8000-0000000000aa', 'سعد', '+963900000099');
insert into stations (organization_id, name, currency_code) select organization_id, 'محطة أخرى', currency_code from stations where id = :'station';
select id as other_station from stations where name = 'محطة أخرى' \gset
insert into reward_tiers (station_id, points_threshold, title) values (:'other_station', 5, 'مكافأة محطة أخرى');
select id as t_other from reward_tiers where station_id = :'other_station' \gset

-- =====================================================================
-- 1. Lookup at the pump lists only the rewards she can afford
-- =====================================================================
select pg_temp.as_user(:'khaled');
select lookup_customer_for_sale(:'station', :'token') as look \gset
select pg_temp.ok((:'look'::jsonb ->> 'points')::int = 120, 'lookup still returns her points');
select pg_temp.ok((select jsonb_agg(r ->> 'title') = '["قهوة مجانية", "لتر مجاني"]'::jsonb from jsonb_array_elements(:'look'::jsonb -> 'rewards') r),
                  'rewards: only the affordable active tiers, cheapest first (not the 200-point one, not the hidden one)');
select pg_temp.ok((select bool_and((r ->> 'has_code')::boolean = false) from jsonb_array_elements(:'look'::jsonb -> 'rewards') r), 'no coupon code yet');
select pg_temp.ok(not (:'look'::jsonb -> 'rewards' -> 0 ? 'code'), 'and the lookup never carries a code itself');

-- =====================================================================
-- 2. Coupon codes: owner-only, validated, secret from everyone else
-- =====================================================================
select pg_temp.as_user(:'owner');
insert into reward_tier_codes (tier_id, code) values (:'tl', 'FREE-LITER');
select pg_temp.ok((select station_id = :'station' from reward_tier_codes where tier_id = :'tl'), 'the owner sets a code; the station is derived from the tier');
select pg_temp.throws(format('insert into reward_tier_codes (tier_id, code) values (%L, %L)', :'tw', 'ab'), '23514', 'a too-short code is refused');
select pg_temp.throws(format('insert into reward_tier_codes (tier_id, code) values (%L, %L)', :'tw', 'free liter'), '23514', 'a code with spaces / lower case is refused');
select pg_temp.throws(format('insert into reward_tier_codes (tier_id, code) values (%L, %L)', :'t_other', 'OTHER-1'), '42501', 'the owner cannot set a code on another station''s tier');
select pg_temp.as_user(:'mgr');
select pg_temp.throws(format('insert into reward_tier_codes (tier_id, code) values (%L, %L)', :'tw', 'WASH-1'), '42501', 'a shift manager cannot set codes');
select pg_temp.as_user(:'acct');
select pg_temp.throws(format('insert into reward_tier_codes (tier_id, code) values (%L, %L)', :'tw', 'WASH-1'), '42501', 'nor an accountant');
select pg_temp.ok((select count(*) = 0 from reward_tier_codes), 'and an accountant cannot read them');
select pg_temp.as_user(:'khaled');
select pg_temp.ok((select count(*) = 0 from reward_tier_codes), 'nor an attendant');
select pg_temp.as_user(:'rana');
select pg_temp.ok((select count(*) = 0 from reward_tier_codes), 'nor a customer before she redeems');
reset role;
set local role anon;
select pg_temp.throws('select count(*) from reward_tier_codes', '42501', 'a guest has no access to the table at all');
reset role;

select pg_temp.as_user(:'khaled');
select lookup_customer_for_sale(:'station', :'token') as look2 \gset
select pg_temp.ok((select (r ->> 'has_code')::boolean from jsonb_array_elements(:'look2'::jsonb -> 'rewards') r where r ->> 'title' = 'لتر مجاني'), 'the lookup now flags that this reward carries a code');

-- =====================================================================
-- 3. Redeeming: deducts once, snapshots, never exposes the code to the worker
-- =====================================================================
select redeem_reward(:'station', :'rana', :'tl', :'req1') as r1 \gset
select pg_temp.ok((:'r1'::jsonb ->> 'balance')::int = 70 and (:'r1'::jsonb ->> 'points_spent')::int = 50 and :'r1'::jsonb ->> 'title' = 'لتر مجاني',
                  'an attendant redeems the 50-point reward: balance 120 → 70');
select pg_temp.ok((:'r1'::jsonb ->> 'has_code')::boolean and not (:'r1'::jsonb ? 'coupon_code'), 'the result says a code exists but does not carry it');
reset role;
select pg_temp.ok((select count(*) = 1 and sum(points) = -50 from loyalty_ledger where customer_id = :'rana' and reason = 'صرف مكافأة: لتر مجاني'), 'one negative ledger row of 50 points');
select pg_temp.ok((select customer_name = 'رنا' and tier_title = 'لتر مجاني' and coupon_code = 'FREE-LITER' and redeemed_by = :'khaled'
                          and redeemed_by_name = 'خالد العمر' and points_spent = 50 and ledger_id is not null
                     from reward_redemptions where request_id = :'req1'), 'the redemption stores first name, title, code, worker (snapshots)');
select pg_temp.ok((select count(*) = 1 from audit_log where entity = 'reward_redemptions' and action = 'redeem' and station_id = :'station'
                          and not (after ? 'coupon_code')), 'it is audited, without the coupon code');

-- a retry (dropped response, double tap) returns the first result and deducts nothing more
select pg_temp.as_user(:'khaled');
select redeem_reward(:'station', :'rana', :'tl', :'req1') as r1b \gset
select pg_temp.ok(:'r1b'::jsonb ->> 'redemption_id' = :'r1'::jsonb ->> 'redemption_id' and (:'r1b'::jsonb ->> 'balance')::int = 70, 'the same request id returns the first result');
reset role;
select pg_temp.ok((select count(*) = 1 from loyalty_ledger where customer_id = :'rana' and reason like 'صرف مكافأة%'), 'and nothing was deducted twice');
select pg_temp.as_user(:'khaled');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req1'), 'FUELOS_ID_CONFLICT', 'the same request id for a different reward is a conflict');

-- not enough points, hidden or foreign tiers, unknown customer
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tw', :'req2'), 'FUELOS_INSUFFICIENT_POINTS', '70 points do not buy the 200-point reward');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tx', :'req2'), 'FUELOS_NOT_FOUND', 'a hidden reward cannot be redeemed');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'t_other', :'req2'), 'FUELOS_NOT_FOUND', 'nor another station''s reward');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', gen_random_uuid(), :'tl', :'req2'), 'FUELOS_NOT_FOUND', 'nor for an unknown customer');
select pg_temp.throws(format('select redeem_reward(%L, null, %L, %L)', :'station', :'tl', :'req2'), 'FUELOS_BAD_REQUEST', 'missing ids are a bad request');
reset role;
select pg_temp.ok((select sum(points) = 70 from loyalty_ledger where customer_id = :'rana' and station_id = :'station'), 'none of the refused attempts touched her balance');

-- spend the rest: 70 → 20 → 0, then nothing is left to spend
select pg_temp.as_user(:'mgr');
select redeem_reward(:'station', :'rana', :'tl', :'req3') as r3 \gset
select pg_temp.ok((:'r3'::jsonb ->> 'balance')::int = 20, 'a shift manager can redeem too: 70 → 20');
select pg_temp.as_user(:'owner');
select redeem_reward(:'station', :'rana', :'tc', :'req5') as r5 \gset
select pg_temp.ok((:'r5'::jsonb ->> 'balance')::int = 0 and not (:'r5'::jsonb ->> 'has_code')::boolean, 'and the owner: 20 → 0, a reward without a code');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req6'), 'FUELOS_INSUFFICIENT_POINTS', 'at zero nothing can be redeemed');

-- =====================================================================
-- 4. Who may call it
-- =====================================================================
select pg_temp.as_user(:'acct');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req7'), '42501', 'an accountant cannot redeem');
select pg_temp.as_user(:'rana');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req7'), '42501', 'a customer cannot redeem for herself');
reset role;
set local role anon;
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req7'), '42501', 'a guest cannot call it');
reset role;

-- =====================================================================
-- 5. Reading redemptions
-- =====================================================================
select pg_temp.as_user(:'rana');
select pg_temp.ok((select count(*) = 3 from reward_redemptions), 'she sees her three redemptions');
select pg_temp.ok((select count(*) = 2 and bool_and(coupon_code = 'FREE-LITER') from reward_redemptions where tier_title = 'لتر مجاني'), 'including the coupon code she earned');
select pg_temp.as_user('11111111-0000-4000-8000-0000000000aa');
select pg_temp.ok((select count(*) = 0 from reward_redemptions), 'another customer sees none of them');
select pg_temp.as_user(:'owner');
select pg_temp.ok((select count(*) = 3 from reward_redemptions), 'the owner sees the station''s redemptions');
select pg_temp.as_user(:'acct');
select pg_temp.ok((select count(*) = 3 from reward_redemptions), 'and so does the accountant');
select pg_temp.as_user(:'khaled');
select pg_temp.ok((select count(*) = 0 from reward_redemptions), 'an attendant does not read the log');
select pg_temp.as_user(:'rana');
select pg_temp.throws(format('insert into reward_redemptions (request_id, station_id, customer_id, customer_name, tier_title, points_spent) values (gen_random_uuid(), %L, %L, %L, %L, 1)', :'station', :'rana', 'x', 'x'), '42501', 'no one writes redemptions directly');
select pg_temp.throws('update reward_redemptions set points_spent = 1', '42501', 'nor edits them');
select pg_temp.throws('delete from reward_redemptions', '42501', 'nor deletes them');
reset role;
set local role anon;
select pg_temp.throws('select count(*) from reward_redemptions', '42501', 'a guest reads nothing');
reset role;

-- =====================================================================
-- 6. Switching a section off
-- =====================================================================
update station_features set enabled = false where station_id = :'station' and feature = 'loyalty';
select pg_temp.as_user(:'khaled');
select pg_temp.throws(format('select redeem_reward(%L, %L, %L, %L)', :'station', :'rana', :'tc', :'req7'), 'FUELOS_FEATURE_DISABLED', 'loyalty off: no redeeming');
select lookup_customer_for_sale(:'station', :'token') as look3 \gset
select pg_temp.ok((:'look3'::jsonb ->> 'points')::int = 0 and :'look3'::jsonb -> 'rewards' = '[]'::jsonb, 'and the lookup shows no points and no rewards');
select pg_temp.as_user(:'rana');
select pg_temp.ok((select count(*) = 0 from reward_redemptions), 'her history is hidden while loyalty is off (no error)');
select pg_temp.ok((select count(*) = 0 from reward_tiers where station_id = :'station'), 'and so are the tiers');
reset role;
update station_features set enabled = true where station_id = :'station' and feature = 'loyalty';
select pg_temp.as_user(:'rana');
select pg_temp.ok((select count(*) = 3 from reward_redemptions), 'switching it back on restores everything');
reset role;
rollback;
