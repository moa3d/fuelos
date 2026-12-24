-- Platform admins activate / suspend stations. Until now only a station's owner had an UPDATE policy on `stations`,
-- so nobody on the platform side could change a station's status (and an owner could change his own).
-- admin_set_station_status: platform_admin only. The stations_audit trigger records the before/after row with the actor.
create or replace function public.admin_set_station_status(p_station uuid, p_status text)
 returns text language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare v_before station_status;
begin
  if not is_platform_admin() then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  if p_status is null or p_status not in ('setup', 'active', 'suspended') then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'status';
  end if;
  select status into v_before from stations where id = p_station for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'station';
  end if;
  if v_before <> p_status::station_status then
    update stations set status = p_status::station_status where id = p_station;
  end if;
  return p_status;
end $function$;
revoke all on function public.admin_set_station_status(uuid, text) from public, anon;
grant execute on function public.admin_set_station_status(uuid, text) to authenticated, service_role;
