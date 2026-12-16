-- Spending loyalty points. Until now points could be earned (loyalty_ledger) but never spent.
--   reward_tier_codes   an optional coupon code per reward tier (owner-only; partner perks such as free delivery at
--                       another shop are handed out as an ordinary coupon code, no integration)
--   reward_redemptions  one row per redemption, with snapshots of the title, customer name and coupon code
--   redeem_reward       the worker/owner redeems a tier for a customer: negative ledger row + redemption + audit,
--                       idempotent on p_request
--   lookup_customer_for_sale gains `rewards` (the tiers the customer can afford right now)
-- Redemption needs the `sales` AND `loyalty` features, like the rest of the pump-side loyalty flow.

-- ---------- coupon codes (owner-only) ----------
create table public.reward_tier_codes (
  tier_id    uuid primary key references public.reward_tiers (id) on delete cascade,
  station_id uuid not null references public.stations (id) on delete cascade,
  code       text not null check (code ~ '^[A-Z0-9-]{3,20}$'),
  updated_at timestamptz not null default now()
);
alter table public.reward_tier_codes enable row level security;

-- station_id is derived from the tier, so a client only sends { tier_id, code } and can never point a code at
-- another station's tier
create function public.reward_tier_codes_fill() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
begin
  select station_id into new.station_id from reward_tiers where id = new.tier_id;
  if new.station_id is null then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'tier';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger reward_tier_codes_fill before insert or update on public.reward_tier_codes
  for each row execute function public.reward_tier_codes_fill();
revoke all on function public.reward_tier_codes_fill() from public, anon, authenticated;

create policy feature_gate on public.reward_tier_codes as restrictive for all
  using (public.feature_visible(station_id, 'loyalty')) with check (public.feature_visible(station_id, 'loyalty'));
create policy reward_tier_codes_owner on public.reward_tier_codes for all
  using (public.is_owner(station_id)) with check (public.is_owner(station_id));
revoke all on public.reward_tier_codes from anon;
grant select, insert, update, delete on public.reward_tier_codes to authenticated;

-- ---------- redemptions (read-only for clients) ----------
create table public.reward_redemptions (
  id              uuid primary key default gen_random_uuid(),
  request_id      uuid not null unique,
  station_id      uuid not null references public.stations (id) on delete cascade,
  customer_id     uuid not null references public.customers (id),
  customer_name   text not null,
  tier_id         uuid references public.reward_tiers (id) on delete set null,
  tier_title      text not null,
  points_spent    integer not null check (points_spent > 0),
  coupon_code     text,
  redeemed_by     uuid,
  redeemed_by_name text,
  ledger_id       bigint references public.loyalty_ledger (id),
  created_at      timestamptz not null default now()
);
create index on public.reward_redemptions (customer_id, created_at desc);
create index on public.reward_redemptions (station_id, created_at desc);
alter table public.reward_redemptions enable row level security;

create policy feature_gate on public.reward_redemptions as restrictive for all
  using (public.feature_visible(station_id, 'loyalty'));
create policy reward_redemptions_read on public.reward_redemptions for select
  using (customer_id = auth.uid() or public.is_finance(station_id));
revoke all on public.reward_redemptions from anon, authenticated;
grant select on public.reward_redemptions to authenticated;

-- ---------- redeem ----------
create function public.redeem_reward(p_station uuid, p_customer uuid, p_tier uuid, p_request uuid)
 returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_cust customers; v_tier reward_tiers; v_red reward_redemptions;
  v_balance int; v_ledger bigint; v_code text; v_worker text;
begin
  perform require_role(p_station, array['owner', 'shift_manager', 'attendant']::member_role[]);
  perform public.require_feature(p_station, 'sales');
  perform public.require_feature(p_station, 'loyalty');
  if p_customer is null or p_tier is null or p_request is null then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'ids';
  end if;

  -- serialises redemptions of one customer (FOR NO KEY UPDATE does not block ledger inserts' FK check)
  select * into v_cust from customers where id = p_customer for no key update;
  if not found then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'customer';
  end if;

  -- a retry with the same request id returns the first result and deducts nothing again
  select * into v_red from reward_redemptions where request_id = p_request;
  if found then
    if v_red.station_id <> p_station or v_red.customer_id <> p_customer or v_red.tier_id is distinct from p_tier then
      raise exception using errcode = 'P0001', message = 'FUELOS_ID_CONFLICT', detail = 'request';
    end if;
    return jsonb_build_object('redemption_id', v_red.id, 'title', v_red.tier_title, 'points_spent', v_red.points_spent,
      'balance', coalesce((select sum(points) from loyalty_ledger where customer_id = p_customer and station_id = p_station), 0)::int,
      'has_code', v_red.coupon_code is not null);
  end if;

  select * into v_tier from reward_tiers where id = p_tier and station_id = p_station and is_active;
  if not found then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'tier';
  end if;

  select coalesce(sum(points), 0)::int into v_balance from loyalty_ledger where customer_id = p_customer and station_id = p_station;
  if v_balance < v_tier.points_threshold then
    raise exception using errcode = 'P0001', message = 'FUELOS_INSUFFICIENT_POINTS',
      detail = format('balance %s, needs %s', v_balance, v_tier.points_threshold);
  end if;

  insert into loyalty_ledger (customer_id, station_id, invoice_id, points, reason)
  values (p_customer, p_station, null, -v_tier.points_threshold, 'صرف مكافأة: ' || v_tier.title)
  returning id into v_ledger;

  select code into v_code from reward_tier_codes where tier_id = p_tier;
  select display_name into v_worker from station_members where station_id = p_station and user_id = auth.uid() limit 1;

  insert into reward_redemptions (request_id, station_id, customer_id, customer_name, tier_id, tier_title,
                                  points_spent, coupon_code, redeemed_by, redeemed_by_name, ledger_id)
  values (p_request, p_station, p_customer,
          coalesce(nullif(split_part(trim(v_cust.full_name), ' ', 1), ''), 'زبون'),
          p_tier, v_tier.title, v_tier.points_threshold, v_code, auth.uid(), v_worker, v_ledger)
  returning * into v_red;

  -- the coupon code stays out of the audit trail
  insert into audit_log (actor_id, station_id, action, entity, entity_id, after)
  values (auth.uid(), p_station, 'redeem', 'reward_redemptions', v_red.id::text, to_jsonb(v_red) - 'coupon_code');

  return jsonb_build_object('redemption_id', v_red.id, 'title', v_red.tier_title, 'points_spent', v_red.points_spent,
    'balance', v_balance - v_tier.points_threshold, 'has_code', v_code is not null);
end $function$;
revoke all on function public.redeem_reward(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.redeem_reward(uuid, uuid, uuid, uuid) to authenticated;

-- ---------- lookup at the pump: add the rewards the customer can afford ----------
create or replace function public.lookup_customer_for_sale(p_station uuid, p_query text)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare
  q text := upper(regexp_replace(coalesce(p_query, ''), '\s', '', 'g'));
  digits text := regexp_replace(coalesce(p_query, ''), '\D', '', 'g');
  ids uuid[]; v_by text := 'card'; c customers; v_points int; v_loyalty boolean;
begin
  perform require_role(p_station, array['owner', 'shift_manager', 'attendant']::member_role[]);
  perform public.require_feature(p_station, 'sales');
  if length(q) < 6 then return null; end if;

  select array_agg(id) into ids from customers where qr_token = q;
  if ids is null and length(digits) >= 9 then
    v_by := 'phone';
    select array_agg(id) into ids from (
      select id from customers where right(regexp_replace(phone, '\D', '', 'g'), 9) = right(digits, 9) limit 2) x;
  end if;
  if ids is null or array_length(ids, 1) <> 1 then return null; end if;

  select * into c from customers where id = ids[1];
  v_loyalty := public.station_has_feature(p_station, 'loyalty');
  v_points := case when v_loyalty
    then coalesce((select sum(points) from loyalty_ledger where customer_id = c.id and station_id = p_station), 0)::int
    else 0 end;
  return jsonb_build_object(
    'customer_id', c.id,
    'display_name', coalesce(nullif(split_part(trim(c.full_name), ' ', 1), ''), 'زبون'),
    'matched_by', v_by,
    'points', v_points,
    'rewards', case when v_loyalty then coalesce((
        select jsonb_agg(jsonb_build_object('tier_id', t.id, 'title', t.title, 'points_required', t.points_threshold,
                                            'has_code', exists (select 1 from reward_tier_codes k where k.tier_id = t.id))
                         order by t.points_threshold, t.created_at)
          from reward_tiers t
         where t.station_id = p_station and t.is_active and t.points_threshold <= v_points), '[]'::jsonb)
      else '[]'::jsonb end);
end $function$;
