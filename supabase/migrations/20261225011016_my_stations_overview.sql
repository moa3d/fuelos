-- One row per station the caller runs, for the owner app's «كل محطاتي» page.
-- Design: docs/superpowers/specs/2026-12-25-all-stations-design.md
create function public.my_stations_overview(p_period text)
returns table (station_id uuid, station_name text, city text, station_status text, currency_code text, my_role member_role,
               sales_on boolean, inventory_on boolean, period_from timestamptz, period_to timestamptz,
               sold_liters numeric, sold_amount numeric, fills int, shifts int, open_shifts int,
               pending_approvals int, low_tanks int)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare m record; b jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  for m in
    select s.id, s.name, s.city, s.status::text as status, s.currency_code::text as currency, x.role
      from station_members x join stations s on s.id = x.station_id
     where x.user_id = auth.uid() and x.status = 'active' and x.role in ('owner', 'accountant', 'shift_manager')
     order by s.name, s.id
  loop
    b := station_period_bounds(m.id, p_period);   -- each station in its own time zone; rejects an unknown period
    station_id := m.id; station_name := m.name; city := m.city; station_status := m.status; currency_code := m.currency; my_role := m.role;
    period_from := (b ->> 'from')::timestamptz; period_to := (b ->> 'to')::timestamptz;
    sales_on := public.feature_ok(m.id, 'sales'); inventory_on := public.feature_ok(m.id, 'inventory');
    sold_liters := null; sold_amount := null; fills := null; shifts := null; open_shifts := null; pending_approvals := null; low_tanks := null;
    if sales_on then
      -- the same numbers as the «مبيعات العمال» card
      select coalesce(sum(t.sold_liters), 0), coalesce(sum(t.sold_amount), 0), coalesce(sum(t.fills), 0)::int, coalesce(sum(t.shifts), 0)::int
        into sold_liters, sold_amount, fills, shifts
        from station_attendant_totals(m.id, period_from, period_to) t;
      -- open now, whatever the period
      select count(*)::int into open_shifts from public.shifts s where s.station_id = m.id and s.status in ('open', 'reopened');
      select count(*)::int into pending_approvals from approval_requests a where a.station_id = m.id and a.status = 'pending';
    end if;
    if inventory_on then
      select count(*)::int into low_tanks from tanks t join tank_book_levels l on l.tank_id = t.id
       where t.station_id = m.id and t.is_active and l.book_pct < t.min_level_pct;
    end if;
    return next;
  end loop;
end $function$;
revoke all on function public.my_stations_overview(text) from public, anon;
grant execute on function public.my_stations_overview(text) to authenticated;
