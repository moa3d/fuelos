-- Sales per attendant for the owner dashboard, and the attendant's own fills for the worker app.
-- Design: docs/superpowers/specs/2026-12-25-attendant-sales-design.md

create function public.station_attendant_totals(p_station uuid, p_from timestamptz, p_to timestamptz)
returns table (attendant_id uuid, display_name text, is_active boolean, shifts int, open_shifts int, fills int,
               sold_liters numeric, sold_amount numeric, unrecorded_liters numeric)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
begin
  perform require_role(p_station, array['owner', 'accountant', 'shift_manager']::member_role[]);
  perform public.require_feature(p_station, 'sales');
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'from must be before to';
  end if;
  return query
  with sh as materialized (
    select s.id, s.attendant_id as uid, s.status, s.opened_at from shifts s
     where s.station_id = p_station and s.opened_at >= p_from and s.opened_at < p_to),
  -- one row per leg: the meter counts once the leg is closed; until then the recorded fills stand in
  leg as (
    select sh.uid, l.ended_at is not null and coalesce(m.complete, false) as metered,
           coalesce(m.liters, 0) as m_liters, coalesce(m.amount, 0) as m_amount,
           coalesce(f.n, 0) as n, coalesce(f.liters, 0) as f_liters, coalesce(f.amount, 0) as f_amount
      from sh join shift_legs l on l.shift_id = sh.id
      left join lateral (
        select bool_and(lr.closing_reading is not null) as complete,
               sum(coalesce(lr.closing_reading, lr.opening_reading) - lr.opening_reading) as liters,
               sum(round((coalesce(lr.closing_reading, lr.opening_reading) - lr.opening_reading)
                     * coalesce((select pr.price from prices pr
                                  where pr.station_id = p_station and pr.product_id = t.product_id
                                    and pr.effective_at <= sh.opened_at
                                  order by pr.effective_at desc limit 1), 0), 2)) as amount
          from leg_readings lr join nozzles nz on nz.id = lr.nozzle_id join tanks t on t.id = nz.tank_id
         where lr.leg_id = l.id) m on true
      left join lateral (
        select count(*) as n, sum(x.liters) as liters, sum(x.amount) as amount
          from sales x where x.leg_id = l.id and x.status <> 'voided') f on true),
  sold as (
    select leg.uid, sum(leg.n)::int as fills,
           sum(case when leg.metered then leg.m_liters else leg.f_liters end) as liters,
           sum(case when leg.metered then leg.m_amount else leg.f_amount end) as amount,
           coalesce(sum(leg.m_liters - leg.f_liters) filter (where leg.metered), 0) as unrecorded
      from leg group by leg.uid),
  who as (
    select sh.uid, count(*)::int as n, (count(*) filter (where sh.status in ('open', 'reopened')))::int as n_open
      from sh group by sh.uid)
  select w.uid, coalesce(nullif(trim(mb.display_name), ''), 'عامل سابق'), coalesce(mb.status = 'active', false), w.n, w.n_open,
         coalesce(s.fills, 0), coalesce(s.liters, 0), coalesce(s.amount, 0), coalesce(s.unrecorded, 0)
    from who w left join sold s on s.uid = w.uid
    left join lateral (select x.display_name, x.status from station_members x
                        where x.station_id = p_station and x.user_id = w.uid limit 1) mb on true
   order by 7 desc, 2, 1;
end $function$;

create function public.attendant_fills(p_station uuid, p_attendant uuid, p_from timestamptz, p_to timestamptz,
                                       p_before_at timestamptz default null, p_before_id uuid default null, p_limit int default 50)
returns table (sale_id uuid, filled_at timestamptz, received_at timestamptz, pump_number int, product_name text, liters numeric,
               unit_price numeric, amount numeric, payment_method payment_method, status sale_status,
               invoice_number bigint, company_name text, customer_name text)
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
begin
  perform require_role(p_station, array['owner', 'accountant', 'shift_manager']::member_role[]);
  perform public.require_feature(p_station, 'sales');
  -- same rule as station_attendant_totals: the period is the shift's opening time, so the list adds up to the row
  return query
  select x.id, x.client_created_at, x.received_at, p.number, x.product_name, x.liters, x.unit_price, x.amount,
         x.payment_method, x.status, i.number, c.name, cu.full_name
    from shifts s join sales x on x.shift_id = s.id
    join shift_legs l on l.id = x.leg_id join pumps p on p.id = l.pump_id
    left join invoices i on i.sale_id = x.id
    left join company_accounts c on c.id = x.company_account_id
    left join customers cu on cu.id = x.customer_id
   where s.station_id = p_station and s.attendant_id = p_attendant and s.opened_at >= p_from and s.opened_at < p_to
     and (p_before_at is null or (x.client_created_at, x.id) < (p_before_at, p_before_id))
   order by x.client_created_at desc, x.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 100);
end $function$;

create function public.my_fills(p_station uuid, p_period text, p_before_at timestamptz default null, p_before_id uuid default null, p_limit int default 50)
returns jsonb
language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $function$
declare v_from timestamptz; v_tz text; v_totals jsonb; v_rows jsonb;
begin
  if auth.uid() is null or not coalesce(is_station_member(p_station), false) then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  if not (public.feature_ok(p_station, 'sales') or public.has_open_shift(p_station)) then
    raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DISABLED', detail = 'sales';
  end if;
  select timezone into v_tz from stations where id = p_station;
  case p_period
    when 'today'  then v_from := ((now() at time zone v_tz)::date)::timestamp at time zone v_tz;
    when '30days' then v_from := ((now() at time zone v_tz)::date - 29)::timestamp at time zone v_tz;
    else raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'period: today | 30days';
  end case;
  if p_before_at is null then
    select jsonb_build_object('fills', count(*), 'liters', coalesce(sum(x.liters), 0), 'amount', coalesce(sum(x.amount), 0))
      into v_totals
      from shifts s join sales x on x.shift_id = s.id
     where s.station_id = p_station and s.attendant_id = auth.uid() and x.client_created_at >= v_from and x.status <> 'voided';
  end if;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.filled_at desc, r.sale_id desc), '[]'::jsonb) into v_rows
    from (select x.id as sale_id, x.client_created_at as filled_at, p.number as pump_number, x.product_name, x.liters, x.unit_price,
                 x.amount, x.payment_method, x.status, i.number as invoice_number, c.name as company_name
            from shifts s join sales x on x.shift_id = s.id
            join shift_legs l on l.id = x.leg_id join pumps p on p.id = l.pump_id
            left join invoices i on i.sale_id = x.id
            left join company_accounts c on c.id = x.company_account_id
           where s.station_id = p_station and s.attendant_id = auth.uid() and x.client_created_at >= v_from
             and (p_before_at is null or (x.client_created_at, x.id) < (p_before_at, p_before_id))
           order by x.client_created_at desc, x.id desc
           limit least(greatest(coalesce(p_limit, 50), 1), 100)) r;
  return jsonb_build_object('from', v_from, 'totals', v_totals, 'rows', v_rows);
end $function$;

revoke all on function public.station_attendant_totals(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.attendant_fills(uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, int) from public, anon;
revoke all on function public.my_fills(uuid, text, timestamptz, uuid, int) from public, anon;
grant execute on function public.station_attendant_totals(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.attendant_fills(uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, int) to authenticated;
grant execute on function public.my_fills(uuid, text, timestamptz, uuid, int) to authenticated;
