-- I1: with the sales section switched off, the worker app must still be able to show the PIN list to workers who have
-- a shift open (or reopened) on the station, so they can sign in and close it. device_roster therefore answers:
--   sales on : { ok: true, station, members: all PIN-enabled attendants/shift managers, sales_enabled: true }
--   sales off: { ok: true, station, members: only those with an open/reopened shift, sales_enabled: false }
--              or { ok: false, code: FUELOS_SALES_NOT_ENABLED } when nobody has an open shift.
create or replace function public.device_roster(p_device_id text, p_secret text)
 returns jsonb language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare v_station uuid; v_sales boolean; v_members jsonb;
begin
  v_station := device_station(p_device_id, p_secret);
  if v_station is null then
    return jsonb_build_object('ok', false, 'code', 'FUELOS_DEVICE_NOT_REGISTERED');
  end if;
  v_sales := public.station_has_feature(v_station, 'sales');
  select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'display_name', m.display_name, 'role', m.role)
                            order by m.display_name), '[]'::jsonb)
    into v_members
    from station_members m
    join member_pins p on p.station_id = m.station_id and p.user_id = m.user_id
   where m.station_id = v_station and m.status = 'active' and m.role in ('attendant', 'shift_manager')
     and (v_sales or exists (select 1 from shifts sh
                              where sh.station_id = v_station and sh.attendant_id = m.user_id
                                and sh.status in ('open', 'reopened')));
  if not v_sales and jsonb_array_length(v_members) = 0 then
    return jsonb_build_object('ok', false, 'code', 'FUELOS_SALES_NOT_ENABLED');
  end if;
  return jsonb_build_object(
    'ok', true,
    'station', (select jsonb_build_object('id', s.id, 'name', s.name) from stations s where s.id = v_station),
    'members', v_members,
    'sales_enabled', v_sales);
end $function$;
