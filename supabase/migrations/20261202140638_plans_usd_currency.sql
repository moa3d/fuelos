-- C1: currency on plans / payments / MRR snapshots, USD plans, subscription remap, price RPC.
alter table public.plans add column currency char(3) not null default 'USD';
alter table public.plans add column is_active boolean not null default true;

-- existing money rows were recorded against the old Syrian-pound prices: mark them SYP, default to USD afterwards
alter table public.subscription_payments add column currency char(3) not null default 'SYP';
alter table public.subscription_payments alter column currency set default 'USD';
alter table public.mrr_snapshots add column currency char(3) not null default 'SYP';
alter table public.mrr_snapshots alter column currency set default 'USD';

-- old plans: kept (history references them), retired
update public.plans set currency = 'SYP', is_active = false where code in ('basic', 'pro', 'network');

-- plan names describe the usual contents; `features` = suggested sections only (never enforced)
insert into public.plans (code, name, monthly_price, per_station, limits, features, currency) values
  ('free',     'مجانية', 0,  false, '{"users": null, "stations": 1}'::jsonb, array['publish','offers'], 'USD'),
  ('operate',  'تشغيل',  35, false, '{"users": null, "stations": 1}'::jsonb, array['publish','offers','sales','inventory','debts'], 'USD'),
  ('complete', 'متكاملة', 60, false, '{"users": null, "stations": 1}'::jsonb, array['publish','offers','sales','inventory','debts','accounting','reports','loyalty'], 'USD');

-- the two existing subscriptions move to the new plans
update public.subscriptions set plan_id = (select id from public.plans where code = 'complete')
 where plan_id = (select id from public.plans where code = 'pro');
update public.subscriptions set plan_id = (select id from public.plans where code = 'free')
 where plan_id = (select id from public.plans where code = 'basic');

-- MRR snapshots carry the plan's currency
create or replace function public.snapshot_mrr(p_month date default null)
 returns integer language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_month date := date_trunc('month', coalesce(p_month, current_date))::date; n int;
begin
  insert into mrr_snapshots (month, organization_id, plan_id, stations, amount, currency)
  select v_month, sub.organization_id, sub.plan_id, st.n,
         case when pl.per_station then pl.monthly_price * st.n else pl.monthly_price end, pl.currency
    from subscriptions sub
    join plans pl on pl.id = sub.plan_id
    cross join lateral (select count(*)::int as n from stations s where s.organization_id = sub.organization_id) st
   where sub.status = 'active'
  on conflict (month, organization_id) do update
    set plan_id = excluded.plan_id, stations = excluded.stations, amount = excluded.amount,
        currency = excluded.currency, taken_at = now();
  get diagnostics n = row_count;
  return n;
end $function$;

-- plan price: platform admin only, audited
create or replace function public.admin_set_plan_price(p_plan uuid, p_price numeric)
 returns void language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_before numeric;
begin
  if not is_platform_admin() then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  if p_price is null or p_price < 0 then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'price';
  end if;
  select monthly_price into v_before from plans where id = p_plan for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'plan';
  end if;
  update plans set monthly_price = p_price where id = p_plan;
  insert into audit_log (actor_id, action, entity, entity_id, before, after)
  values (auth.uid(), 'update', 'plans', p_plan::text,
          jsonb_build_object('monthly_price', v_before), jsonb_build_object('monthly_price', p_price));
end $function$;
revoke all on function public.admin_set_plan_price(uuid, numeric) from public, anon;
grant execute on function public.admin_set_plan_price(uuid, numeric) to authenticated;
