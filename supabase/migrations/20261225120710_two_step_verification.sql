-- Two-step verification (TOTP), enforced in the database.
-- Design: docs/superpowers/specs/2026-12-25-two-step-verification-design.md
-- An account with a verified factor needs an aal2 session. Accounts without one are unchanged.
create function public.mfa_satisfied() returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$f$;
revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

-- attendants and shift managers sign in on the station device with a PIN (always aal1), so they are exempt
create or replace function public.has_station_role(p_station uuid, p_roles member_role[]) returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select exists (select 1 from station_members m
                 where m.station_id = p_station and m.user_id = auth.uid()
                   and m.status = 'active' and m.role = any (p_roles)
                   and (m.role in ('attendant', 'shift_manager') or public.mfa_satisfied()));
$f$;
create or replace function public.is_platform_staff() returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select exists (select 1 from platform_staff where user_id = auth.uid()) and public.mfa_satisfied();
$f$;
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select exists (select 1 from platform_staff where user_id = auth.uid() and role = 'platform_admin') and public.mfa_satisfied();
$f$;
create or replace function public.has_access_grant(p_station uuid) returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $f$
  select exists (select 1 from access_grants g
                 where g.station_id = p_station and g.user_id = auth.uid() and g.expires_at > now()) and public.mfa_satisfied();
$f$;

-- reads station_members directly, so it needs the check itself
create or replace function public.subscribe_owner_push(p_endpoint text, p_p256dh text, p_auth_key text) returns integer
language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare
  v_count integer;
begin
  if coalesce(btrim(p_endpoint), '') = '' or coalesce(btrim(p_p256dh), '') = '' or coalesce(btrim(p_auth_key), '') = '' then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'subscription';
  end if;

  select count(*) into v_count from station_members
   where user_id = auth.uid() and role = 'owner' and status = 'active' and public.mfa_satisfied();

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
$f$;

create function public.admin_station_mfa(p_station uuid)
returns table (user_id uuid, display_name text, role member_role, mfa_enabled boolean)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $f$
begin
  if not coalesce(is_platform_admin(), false) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  return query
    select m.user_id, m.display_name, m.role,
           exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified')
      from station_members m
     where m.station_id = p_station and m.status = 'active' and m.role in ('owner', 'accountant')
     order by m.role, m.display_name;
end $f$;
revoke all on function public.admin_station_mfa(uuid) from public, anon;
grant execute on function public.admin_station_mfa(uuid) to authenticated;
