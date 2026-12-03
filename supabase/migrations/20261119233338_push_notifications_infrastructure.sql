
-- =====================================================================
-- Push notifications: complaints (owner-only) + station promos (all
-- signed-in customers). See docs/superpowers/specs/2026-11-20-push-
-- notifications-design.md and docs/superpowers/plans/2026-11-20-push-
-- notifications.md.
-- =====================================================================

-- pg_net is a Supabase extension. Plain local Postgres (supabase/tests/local) does not have it; the stub there
-- provides net.http_post, so a missing extension must not stop a local rebuild.
do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net not available (%): continuing', sqlerrm;
end $$;

-- ---------------------------------------------------------------------
-- station_promos: a station's self-service marketing offer/promo.
-- Deliberately NOT named "station_offers" -- public.offers already
-- exists for the unrelated loyalty/reward-code feature.
-- One active promo per station max (partial unique index below);
-- create_station_promo() ends any prior active promo before inserting.
-- ---------------------------------------------------------------------
create table public.station_promos (
  id          uuid primary key default gen_random_uuid(),
  station_id  uuid not null references public.stations(id) on delete cascade,
  title       text not null,
  description text not null,
  ends_at     timestamptz,
  created_by  uuid not null references auth.users(id),
  created_at  timestamptz not null default now(),
  ended_at    timestamptz
);

create unique index station_promos_one_active_idx
  on public.station_promos (station_id)
  where ended_at is null;

create index station_promos_station_created_idx
  on public.station_promos (station_id, created_at desc);

alter table public.station_promos enable row level security;
-- No grants to anon/authenticated: writes go through create_station_promo
-- / end_station_promo below; public reads go through the existing
-- station_live_row() / public_stations() (both SECURITY DEFINER).

-- ---------------------------------------------------------------------
-- owner_push_subscriptions: one row per (owner, station, device).
-- subscribe_owner_push() fans a single device out to every station the
-- caller currently owns.
-- ---------------------------------------------------------------------
create table public.owner_push_subscriptions (
  user_id    uuid not null references auth.users(id) on delete cascade,
  station_id uuid not null references public.stations(id) on delete cascade,
  endpoint   text not null,
  p256dh     text not null,
  auth_key   text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, station_id, endpoint)
);

create index owner_push_subscriptions_station_idx
  on public.owner_push_subscriptions (station_id);

alter table public.owner_push_subscriptions enable row level security;
-- No grants to anon/authenticated: subscribe_owner_push/unsubscribe_owner_push
-- below are the only access path. The Edge Function reads via service_role,
-- which bypasses RLS.

-- ---------------------------------------------------------------------
-- customer_push_subscriptions: one row per (registered customer, device).
-- user_id NOT NULL -- no guest/anonymous subscriptions.
-- ---------------------------------------------------------------------
create table public.customer_push_subscriptions (
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text not null,
  p256dh     text not null,
  auth_key   text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

alter table public.customer_push_subscriptions enable row level security;

-- ---------------------------------------------------------------------
-- create_station_promo / end_station_promo
-- owner or shift_manager only (same roles already trusted with
-- set_station_status).
-- ---------------------------------------------------------------------
create or replace function public.create_station_promo(
  p_station uuid, p_title text, p_description text, p_ends_at timestamptz default null
) returns public.station_promos
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_row public.station_promos;
begin
  perform require_role(p_station, array['owner','shift_manager']::member_role[]);

  if coalesce(btrim(p_title), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'title';
  end if;
  if coalesce(btrim(p_description), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'description';
  end if;

  update station_promos set ended_at = now()
   where station_id = p_station and ended_at is null;

  insert into station_promos (station_id, title, description, ends_at, created_by)
  values (p_station, btrim(p_title), btrim(p_description), p_ends_at, auth.uid())
  returning * into v_row;

  insert into audit_log (actor_id, station_id, action, entity, entity_id, after)
  values (auth.uid(), p_station, 'insert', 'station_promos', v_row.id::text, to_jsonb(v_row));

  return v_row;
end;
$$;

create or replace function public.end_station_promo(p_station uuid) returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_id uuid;
begin
  perform require_role(p_station, array['owner','shift_manager']::member_role[]);

  update station_promos set ended_at = now()
   where station_id = p_station and ended_at is null
   returning id into v_id;

  if v_id is not null then
    insert into audit_log (actor_id, station_id, action, entity, entity_id)
    values (auth.uid(), p_station, 'update', 'station_promos', v_id::text);
  end if;
end;
$$;

grant execute on function public.create_station_promo(uuid, text, text, timestamptz) to authenticated;
grant execute on function public.end_station_promo(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- subscribe_owner_push / unsubscribe_owner_push
-- ---------------------------------------------------------------------
create or replace function public.subscribe_owner_push(
  p_endpoint text, p_p256dh text, p_auth_key text
) returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_count integer;
begin
  if coalesce(btrim(p_endpoint), '') = '' or coalesce(btrim(p_p256dh), '') = '' or coalesce(btrim(p_auth_key), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'subscription';
  end if;

  select count(*) into v_count from station_members
   where user_id = auth.uid() and role = 'owner' and status = 'active';

  if v_count = 0 then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED', detail = 'not an owner';
  end if;

  insert into owner_push_subscriptions (user_id, station_id, endpoint, p256dh, auth_key)
  select auth.uid(), m.station_id, p_endpoint, p_p256dh, p_auth_key
    from station_members m
   where m.user_id = auth.uid() and m.role = 'owner' and m.status = 'active'
  on conflict (user_id, station_id, endpoint)
  do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key, created_at = now();

  return v_count;
end;
$$;

create or replace function public.unsubscribe_owner_push(p_endpoint text) returns void
language sql
security definer
set search_path to 'public', 'pg_temp'
as $$
  delete from owner_push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
$$;

grant execute on function public.subscribe_owner_push(text, text, text) to authenticated;
grant execute on function public.unsubscribe_owner_push(text) to authenticated;

-- ---------------------------------------------------------------------
-- subscribe_customer_push / unsubscribe_customer_push
-- Requires an actual row in public.customers (excludes guest/anonymous
-- auth sessions, which have an auth.uid() but no customers row).
-- ---------------------------------------------------------------------
create or replace function public.subscribe_customer_push(
  p_endpoint text, p_p256dh text, p_auth_key text
) returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if coalesce(btrim(p_endpoint), '') = '' or coalesce(btrim(p_p256dh), '') = '' or coalesce(btrim(p_auth_key), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'subscription';
  end if;

  if not exists (select 1 from customers where id = auth.uid()) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED', detail = 'not a registered customer';
  end if;

  insert into customer_push_subscriptions (user_id, endpoint, p256dh, auth_key)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth_key)
  on conflict (user_id, endpoint)
  do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key, created_at = now();
end;
$$;

create or replace function public.unsubscribe_customer_push(p_endpoint text) returns void
language sql
security definer
set search_path to 'public', 'pg_temp'
as $$
  delete from customer_push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
$$;

grant execute on function public.subscribe_customer_push(text, text, text) to authenticated;
grant execute on function public.unsubscribe_customer_push(text) to authenticated;

-- ---------------------------------------------------------------------
-- station_live_row(): add the "offer" field (active promo, or null).
-- Same signature, same other fields -- additive only.
-- ---------------------------------------------------------------------
create or replace function public.station_live_row(p_station uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
as $function$
  with s as (select * from stations where id = p_station),
  st as (select * from station_live_status where station_id = p_station),
  shift_open as (
    select exists (
      select 1 from shifts sh, s
      where sh.station_id = s.id and sh.status = 'open' and sh.closed_at is null
        and sh.opened_at > now() - make_interval(hours => s.max_shift_hours)) as yes),
  o as (
    select case
             when st.is_open is not null and st.open_set_at > now() - interval '12 hours' then st.is_open
             when shift_open.yes then true
             else null
           end as is_open,
           case
             when st.is_open is not null and st.open_set_at > now() - interval '12 hours' then 'manual'
             when shift_open.yes then 'shift'
             else null
           end as open_source,
           case when st.is_open is not null and st.open_set_at > now() - interval '12 hours'
                then st.open_set_at end as open_set_at,
           case when st.crowd_set_at > now() - interval '90 minutes' then st.crowd end as crowd,
           case when st.crowd_set_at > now() - interval '90 minutes' then st.crowd_set_at end as crowd_set_at
      from shift_open left join st on true),
  promo as (
    select title, description, ends_at from station_promos
     where station_id = p_station and ended_at is null
       and (ends_at is null or ends_at > now())
     limit 1)
  select jsonb_build_object(
           'station_id', s.id, 'name', s.name, 'city', s.city, 'address', s.address,
           'lat', s.lat, 'lng', s.lng,
           'is_open', o.is_open, 'open_source', o.open_source, 'open_set_at', o.open_set_at,
           'crowd', o.crowd, 'crowd_set_at', o.crowd_set_at,
           'offer', (select jsonb_build_object('title', promo.title, 'description', promo.description, 'endsAt', promo.ends_at) from promo),
           'products', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'product_id', p.id, 'name', p.name, 'price', cp.price,
                      'price_updated_at', cp.effective_at,
                      'availability', pa.status, 'availability_source', pa.source,
                      'availability_updated_at', pa.updated_at) order by p.name)
               from products p
               left join lateral (select pr.price, pr.effective_at from prices pr
                                   where pr.station_id = s.id and pr.product_id = p.id and pr.effective_at <= now()
                                   order by pr.effective_at desc limit 1) cp on true
               left join product_availability pa on pa.station_id = s.id and pa.product_id = p.id
              where p.station_id = s.id and p.is_active), '[]'::jsonb))
    from s, o;
$function$;

-- ---------------------------------------------------------------------
-- Dispatch: AFTER INSERT on complaints / station_promos calls the
-- push-dispatch Edge Function asynchronously via pg_net. The shared
-- secret below authenticates this call to that one Edge Function only
-- (not a user credential); rotating it means updating both this
-- function and the PUSH_DISPATCH_SECRET Edge Function secret.
-- NOTE: the real value is NOT kept in this file (it must not live in git). The deployed function holds it; a fresh
-- environment must replace __PUSH_DISPATCH_SECRET__ with that environment's PUSH_DISPATCH_SECRET before applying.
-- ---------------------------------------------------------------------
create or replace function public.dispatch_push_event() returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_body jsonb;
begin
  if tg_table_name = 'complaints' then
    v_body := jsonb_build_object(
      'event_type', 'complaint',
      'station_id', new.station_id,
      'complaint_id', new.id,
      'kind', new.kind,
      'subject', new.subject
    );
  elsif tg_table_name = 'station_promos' then
    v_body := jsonb_build_object(
      'event_type', 'promo',
      'station_id', new.station_id,
      'promo_id', new.id,
      'title', new.title
    );
  else
    return new;
  end if;

  perform net.http_post(
    url := 'https://mpjcgarblfixceakyaxy.supabase.co/functions/v1/push-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', '__PUSH_DISPATCH_SECRET__'),
    body := v_body
  );

  return new;
end;
$$;

create trigger complaints_dispatch_push
  after insert on public.complaints
  for each row execute function public.dispatch_push_event();

create trigger station_promos_dispatch_push
  after insert on public.station_promos
  for each row execute function public.dispatch_push_event();

-- ---------------------------------------------------------------------
-- Privacy cleanup: drop a user's owner push subscriptions for a station
-- the moment they're no longer an active owner of it (role change,
-- status change, or row deleted) -- whatever code path updates
-- station_members, not just a specific RPC.
-- ---------------------------------------------------------------------
create or replace function public.cleanup_owner_push_on_membership_change() returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if tg_op = 'DELETE' then
    delete from owner_push_subscriptions
     where user_id = old.user_id and station_id = old.station_id;
    return old;
  end if;

  if new.role <> 'owner' or new.status <> 'active' then
    delete from owner_push_subscriptions
     where user_id = new.user_id and station_id = new.station_id;
  end if;

  return new;
end;
$$;

create trigger station_members_cleanup_owner_push
  after update or delete on public.station_members
  for each row execute function public.cleanup_owner_push_on_membership_change();
