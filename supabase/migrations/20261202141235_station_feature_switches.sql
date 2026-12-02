-- C2: per-station section switches (+ organization-level multi_station), helper functions, admin RPCs.
-- Rollout seed: every existing station gets all eight switches ON and every organization gets multi_station ON,
-- so nothing changes until a platform admin switches something off.

create table public.station_features (
  station_id uuid not null references public.stations(id) on delete cascade,
  feature    text not null check (feature in ('publish','offers','sales','inventory','debts','accounting','reports','loyalty')),
  enabled    boolean not null default false,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now(),
  primary key (station_id, feature)
);
create table public.organization_features (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  feature    text not null check (feature in ('multi_station')),
  enabled    boolean not null default false,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now(),
  primary key (organization_id, feature)
);
alter table public.station_features enable row level security;
alter table public.organization_features enable row level security;
revoke all on public.station_features from anon, authenticated;
revoke all on public.organization_features from anon, authenticated;

insert into public.station_features (station_id, feature, enabled)
select s.id, f, true from public.stations s
 cross join unnest(array['publish','offers','sales','inventory','debts','accounting','reports','loyalty']) f;
insert into public.organization_features (organization_id, feature, enabled)
select o.id, 'multi_station', true from public.organizations o;

-- ---------- helpers ----------
create function public.station_has_feature(p_station uuid, p_feature text) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce((select f.enabled from station_features f where f.station_id = p_station and f.feature = p_feature), false);
$$;

-- for member data: the rule only binds active members of that station (customers, guests and other stations pass);
-- platform staff and active access grants always pass
create function public.feature_ok(p_station uuid, p_feature text) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select not exists (select 1 from station_members m where m.station_id = p_station and m.user_id = auth.uid() and m.status = 'active')
      or public.station_has_feature(p_station, p_feature)
      or coalesce(public.is_platform_staff(), false)
      or coalesce(public.has_access_grant(p_station), false);
$$;

-- for data the public (customers) can see: hidden from everyone but platform staff/grants while the feature is off
create function public.feature_visible(p_station uuid, p_feature text) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select public.station_has_feature(p_station, p_feature)
      or coalesce(public.is_platform_staff(), false)
      or coalesce(public.has_access_grant(p_station), false);
$$;

create function public.require_feature(p_station uuid, p_feature text) returns void
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if p_station is not null and not public.feature_ok(p_station, p_feature) then
    raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DISABLED', detail = p_feature;
  end if;
end $$;

create function public.require_any_feature(p_station uuid, p_features text[]) returns void
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if p_station is not null and not exists (select 1 from unnest(p_features) f where public.feature_ok(p_station, f)) then
    raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DISABLED', detail = array_to_string(p_features, ',');
  end if;
end $$;

create function public.org_has_feature(p_org uuid, p_feature text) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce((select o.enabled from organization_features o where o.organization_id = p_org and o.feature = p_feature), false);
$$;

-- a second station may be added to an organization only with multi_station on; its first station is always allowed
create function public.require_multi_station(p_org uuid) returns void
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if p_org is not null and exists (select 1 from stations s where s.organization_id = p_org)
     and not public.org_has_feature(p_org, 'multi_station')
     and not coalesce(public.is_platform_staff(), false) then
    raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DISABLED', detail = 'multi_station';
  end if;
end $$;

create function public.my_station_features(p_station uuid) returns text[]
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select coalesce(array_agg(x.feature order by x.ord), '{}'::text[]) from (
    select f.feature,
           array_position(array['publish','offers','sales','inventory','debts','accounting','reports','loyalty'], f.feature) ord
      from station_features f
     where f.station_id = p_station and f.enabled
       and (public.is_station_member(p_station) or coalesce(public.is_platform_staff(), false))
    union all
    select o.feature, 99
      from organization_features o join stations s on s.organization_id = o.organization_id
     where s.id = p_station and o.enabled
       and (public.is_station_member(p_station) or coalesce(public.is_platform_staff(), false))
  ) x;
$$;

-- new stations: copy the organization's oldest station; a brand-new organization starts on the free set
create function public.fn_seed_station_features() returns trigger
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_src uuid;
begin
  select s.id into v_src from stations s
   where s.organization_id = new.organization_id and s.id <> new.id order by s.created_at, s.id limit 1;
  if v_src is not null then
    insert into station_features (station_id, feature, enabled)
    select new.id, f.feature, f.enabled from station_features f where f.station_id = v_src
    on conflict do nothing;
  else
    insert into station_features (station_id, feature, enabled)
    select new.id, f, f in ('publish', 'offers')
      from unnest(array['publish','offers','sales','inventory','debts','accounting','reports','loyalty']) f
    on conflict do nothing;
  end if;
  insert into organization_features (organization_id, feature, enabled)
  values (new.organization_id, 'multi_station', false) on conflict do nothing;
  return new;
end $$;
create trigger stations_seed_features after insert on public.stations
  for each row execute function public.fn_seed_station_features();

-- ---------- platform admin RPCs ----------
create function public.admin_station_features(p_station uuid) returns jsonb
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
declare v_plan record;
begin
  if not coalesce(public.is_platform_staff(), false) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  select p.id, p.code, p.name, p.monthly_price, p.currency, p.features into v_plan
    from stations s
    left join lateral (select * from subscriptions sub where sub.organization_id = s.organization_id
                        order by sub.created_at desc, sub.id limit 1) sb on true
    left join plans p on p.id = sb.plan_id
   where s.id = p_station;
  return jsonb_build_object(
    'features', to_jsonb(public.my_station_features(p_station)),
    'suggested', coalesce((select jsonb_agg(f order by array_position(
                   array['publish','offers','sales','inventory','debts','accounting','reports','loyalty'], f))
                 from unnest(coalesce(v_plan.features, '{}')) f
                where f = any (array['publish','offers','sales','inventory','debts','accounting','reports','loyalty'])), '[]'::jsonb),
    'plan', case when v_plan.id is null then null
                 else jsonb_build_object('id', v_plan.id, 'code', v_plan.code, 'name', v_plan.name,
                                         'price', v_plan.monthly_price::text, 'currency', v_plan.currency) end);
end $$;

create function public.admin_set_station_features(p_station uuid, p_features text[]) returns text[]
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare
  v_all text[] := array['publish','offers','sales','inventory','debts','accounting','reports','loyalty'];
  v_new text[]; v_dep text[];
begin
  if not coalesce(public.is_platform_admin(), false) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  if not exists (select 1 from stations where id = p_station) then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'station';
  end if;
  v_new := coalesce((select array_agg(f order by array_position(v_all, f)) from (select distinct f from unnest(coalesce(p_features, '{}')) f where f = any (v_all)) d), '{}'::text[]);
  v_dep := array(select d from unnest(array['debts','accounting','reports']) d where d = any (v_new));
  if cardinality(v_dep) > 0 and not ('sales' = any (v_new)) then
    raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DEPENDENCY', detail = array_to_string(v_dep, ',');
  end if;
  insert into audit_log (actor_id, station_id, action, entity, entity_id, before, after)
  select auth.uid(), p_station, 'update', 'station_features', p_station::text,
         jsonb_build_object('feature', f, 'enabled', coalesce(b.enabled, false)),
         jsonb_build_object('feature', f, 'enabled', f = any (v_new))
    from unnest(v_all) f
    left join station_features b on b.station_id = p_station and b.feature = f
   where coalesce(b.enabled, false) is distinct from (f = any (v_new));
  insert into station_features (station_id, feature, enabled, changed_by, changed_at)
  select p_station, f, f = any (v_new), auth.uid(), now() from unnest(v_all) f
  on conflict (station_id, feature) do update
    set enabled = excluded.enabled, changed_by = excluded.changed_by, changed_at = excluded.changed_at
    where station_features.enabled is distinct from excluded.enabled;
  return v_new;
end $$;

create function public.admin_set_multi_station(p_station uuid, p_enabled boolean) returns boolean
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_org uuid; v_before boolean;
begin
  if not coalesce(public.is_platform_admin(), false) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  select organization_id into v_org from stations where id = p_station;
  if v_org is null then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'station';
  end if;
  v_before := public.org_has_feature(v_org, 'multi_station');
  insert into organization_features (organization_id, feature, enabled, changed_by, changed_at)
  values (v_org, 'multi_station', coalesce(p_enabled, false), auth.uid(), now())
  on conflict (organization_id, feature) do update
    set enabled = excluded.enabled, changed_by = excluded.changed_by, changed_at = excluded.changed_at;
  if v_before is distinct from coalesce(p_enabled, false) then
    insert into audit_log (actor_id, station_id, action, entity, entity_id, before, after)
    values (auth.uid(), p_station, 'update', 'organization_features', v_org::text,
            jsonb_build_object('feature', 'multi_station', 'enabled', v_before),
            jsonb_build_object('feature', 'multi_station', 'enabled', coalesce(p_enabled, false)));
  end if;
  return coalesce(p_enabled, false);
end $$;

-- onboarding: a station created with a plan starts on that plan's suggested sections
create or replace function public.admin_create_station(p_actor uuid, p_owner uuid, p_owner_name text, p_station_name text, p_org_name text default null::text, p_currency character default 'SYP'::bpchar, p_city text default null::text, p_plan uuid default null::uuid, p_trial_days integer default 14, p_lat numeric default null::numeric, p_lng numeric default null::numeric)
 returns table(organization_id uuid, station_id uuid)
 language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_org uuid; v_station uuid;
begin
  if not exists (select 1 from platform_staff where user_id = p_actor and role = 'platform_admin') then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  if coalesce(trim(p_station_name), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_REQUIRED', detail = 'station_name';
  end if;
  if coalesce(trim(p_owner_name), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_REQUIRED', detail = 'owner_name';
  end if;
  if not exists (select 1 from auth.users where id = p_owner) then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'owner';
  end if;
  if p_plan is not null and not exists (select 1 from plans where id = p_plan) then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'plan';
  end if;
  if p_trial_days is null or p_trial_days not between 0 and 90 then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'trial_days';
  end if;

  insert into organizations (name) values (coalesce(nullif(trim(p_org_name), ''), trim(p_station_name))) returning id into v_org;
  insert into stations (organization_id, name, city, currency_code, lat, lng)
  values (v_org, trim(p_station_name), nullif(trim(p_city), ''), upper(p_currency), p_lat, p_lng) returning id into v_station;
  insert into station_members (station_id, user_id, role, status, display_name)
  values (v_station, p_owner, 'owner', 'active', trim(p_owner_name));
  perform create_station_defaults(v_station);
  if p_plan is not null then
    insert into subscriptions (organization_id, plan_id, status, trial_ends_at)
    values (v_org, p_plan, 'trial', now() + make_interval(days => p_trial_days));
    update station_features sf
       set enabled = (sf.feature = any (select unnest(pl.features) from plans pl where pl.id = p_plan))
     where sf.station_id = v_station;
  end if;
  insert into audit_log (actor_id, station_id, action, entity, entity_id, after)
  values (p_actor, v_station, 'onboard_station', 'stations', v_station::text,
          jsonb_build_object('organization_id', v_org, 'owner', p_owner, 'plan', p_plan, 'trial_days', p_trial_days));
  return query select v_org, v_station;
end $function$;

-- adding a second station needs multi_station
do $do$
declare d text; n int;
begin
  d := pg_get_functiondef('public.create_station(uuid,text,character,text,text)'::regprocedure);
  n := (length(d) - length(replace(d, 'insert into stations', ''))) / length('insert into stations');
  if n <> 1 then raise exception 'create_station anchor count = %', n; end if;
  execute replace(d, 'insert into stations', E'perform public.require_multi_station(v_org);\n  insert into stations');
end $do$;

-- execute rights: the helpers are called from policies (anon included); the admin/owner RPCs need a signed-in user
revoke all on function public.station_has_feature(uuid, text), public.feature_ok(uuid, text), public.feature_visible(uuid, text),
  public.require_feature(uuid, text), public.require_any_feature(uuid, text[]), public.org_has_feature(uuid, text),
  public.require_multi_station(uuid), public.my_station_features(uuid), public.fn_seed_station_features(),
  public.admin_station_features(uuid), public.admin_set_station_features(uuid, text[]), public.admin_set_multi_station(uuid, boolean)
  from public, anon;
grant execute on function public.station_has_feature(uuid, text), public.feature_ok(uuid, text), public.feature_visible(uuid, text),
  public.require_feature(uuid, text), public.require_any_feature(uuid, text[]), public.org_has_feature(uuid, text),
  public.require_multi_station(uuid), public.my_station_features(uuid), public.admin_station_features(uuid),
  public.admin_set_station_features(uuid, text[]), public.admin_set_multi_station(uuid, boolean) to authenticated;
grant execute on function public.station_has_feature(uuid, text), public.feature_ok(uuid, text), public.feature_visible(uuid, text) to anon;
