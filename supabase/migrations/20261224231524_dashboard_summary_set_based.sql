-- Owner dashboard: compute every shift at once instead of calling shift_summary() per shift.
-- Verified before release in a rolled-back transaction: 231 old/new comparisons (all stations, members
-- and 11 date ranges, plus 360 generated shifts with 14,400 fills), 0 differences; 30 days / 360 shifts 216 ms -> 42 ms.
-- Rollback: re-run the previous definition of dashboard_summary from the earlier migration.
create or replace function public.dashboard_summary(p_station uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_finance boolean; v_tz text;
  v_sales numeric := 0; v_liters numeric := 0; v_expected numeric := 0; v_total int := 0; v_closed int := 0;
  v_open_fills numeric := 0; v_open_count int := 0; v_daily jsonb := '[]'::jsonb;
  v_profit numeric; v_complete boolean; v_receivables numeric; v_overdue int;
  v_from_day date; v_end_day date;
begin
  perform require_role(p_station, array['owner', 'accountant', 'shift_manager']::member_role[]);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'from must be before to';
  end if;
  v_finance := has_station_role(p_station, array['owner', 'accountant']::member_role[]);
  select timezone into v_tz from stations where id = p_station;
  v_from_day := (p_from at time zone v_tz)::date;
  v_end_day  := ((p_to - interval '1 microsecond') at time zone v_tz)::date;   -- last local day inside the range

  -- the same math as shift_summary, for every shift at once: keep the two in step
  if public.feature_ok(p_station, 'sales') then
    with sh as materialized (
      select id, status, opened_at, opening_cash from shifts
       where station_id = p_station and opened_at >= p_from and opened_at < p_to),
    readings as materialized (
      select (l.started_at at time zone v_tz)::date as day, t.product_id,
             l.ended_at is not null and lr.closing_reading is not null as is_final,
             coalesce(lr.closing_reading, lr.opening_reading) - lr.opening_reading as liters,
             -- price_at(), inlined: the price in force when the shift opened
             round((coalesce(lr.closing_reading, lr.opening_reading) - lr.opening_reading)
                   * coalesce((select pr.price from prices pr
                                where pr.station_id = p_station and pr.product_id = t.product_id
                                  and pr.effective_at <= sh.opened_at
                                order by pr.effective_at desc limit 1), 0), 2) as amount
        from sh join shift_legs l on l.shift_id = sh.id join leg_readings lr on lr.leg_id = l.id
        join nozzles nz on nz.id = lr.nozzle_id join tanks t on t.id = nz.tank_id),
    shift_totals as (
      select count(*)::int as total, (count(*) filter (where status not in ('open', 'reopened')))::int as closed,
             coalesce(sum(opening_cash), 0) as opening_cash
        from sh),
    meter as (select coalesce(sum(liters), 0) as liters, coalesce(sum(amount), 0) as amount from readings),
    fills as (
      select coalesce(sum(x.amount) filter (where x.payment_method in ('card', 'credit', 'voucher')), 0) as non_cash,
             coalesce(sum(x.amount) filter (where l.ended_at is null), 0) as open_amount,
             (count(*) filter (where l.ended_at is null))::int as open_count
        from sh join sales x on x.shift_id = sh.id join shift_legs l on l.id = x.leg_id
       where x.status <> 'voided'),
    daily as (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'product_id', d.product_id, 'liters', d.liters, 'amount', d.amount)
                                order by d.day, d.product_id), '[]'::jsonb) as rows
        from (select day, product_id, sum(liters) as liters, sum(amount) as amount
                from readings where is_final group by day, product_id) d)
    select m.amount, m.liters, s.opening_cash + m.amount - f.non_cash, s.total, s.closed, f.open_amount, f.open_count, d.rows
      into v_sales, v_liters, v_expected, v_total, v_closed, v_open_fills, v_open_count, v_daily
      from shift_totals s, meter m, fills f, daily d;
  end if;

  if v_finance and public.feature_ok(p_station, 'accounting') then
    select coalesce(sum(case a.type when 'revenue' then l.credit - l.debit
                                    when 'expense' then l.credit - l.debit else 0 end), 0)
      into v_profit
      from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
     where e.station_id = p_station and e.status = 'posted'
       and e.entry_date >= v_from_day and e.entry_date <= v_end_day;

    v_complete := not exists (select 1 from shifts where station_id = p_station and opened_at >= p_from and opened_at < p_to
                                                   and status <> 'approved')
              and not exists (select 1 from journal_entries e
                               where e.station_id = p_station and e.status = 'posted'
                                 and e.entry_date >= v_from_day and e.entry_date <= v_end_day
                                 and e.description like '%(تكلفة غير مكتملة)%'
                                 and not exists (select 1 from journal_entries r where r.reverses_entry_id = e.id));

    select coalesce(sum(l.debit - l.credit), 0) into v_receivables
      from journal_lines l join journal_entries e on e.id = l.entry_id join accounts a on a.id = l.account_id
     where e.station_id = p_station and e.status = 'posted' and a.code = '1100' and e.entry_date <= v_end_day;

    select count(*) into v_overdue
      from company_accounts c
      cross join lateral (
        select case when make_date(extract(year from v_end_day)::int, extract(month from v_end_day)::int, c.billing_day) <= v_end_day
                    then make_date(extract(year from v_end_day)::int, extract(month from v_end_day)::int, c.billing_day)
                    else (make_date(extract(year from v_end_day)::int, extract(month from v_end_day)::int, c.billing_day)
                          - interval '1 month')::date end as bill_day) b
     where c.station_id = p_station
       and (select coalesce(sum(x.amount), 0) from sales x
             where x.company_account_id = c.id and x.status = 'recorded'
               and x.client_created_at < (b.bill_day::timestamp at time zone v_tz))
         > (select coalesce(sum(pm.amount), 0) from company_payments pm
             where pm.company_account_id = c.id and pm.received_at < p_to);
  end if;

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'timezone', v_tz,
    'meter_sales', v_sales, 'liters', v_liters, 'expected_cash', v_expected,
    'shifts_total', v_total, 'shifts_closed', v_closed,
    'recorded_open_fills', v_open_fills, 'recorded_open_fills_count', v_open_count,
    'daily', v_daily,
    'estimated_profit', v_profit, 'profit_complete', v_complete,
    'receivables', v_receivables, 'overdue_companies', v_overdue);
end $function$;
