-- FuelOS — scale review (2026-12-18): move four owner-web aggregations into the database.
-- Today owner-web loads rows (capped at 2000/5000, unordered) and adds them up in the browser, so on a busy
-- station company balances, debt aging, customer totals, per-pump sales and the P&L become silently wrong once
-- the cap is hit, and the journal_lines `.in(entry_id, …)` URL grows without bound.
-- All four are SECURITY INVOKER: RLS decides what the caller sees, exactly as with the direct table reads.

-- O5 + O6 aging. Same FIFO as fifoAging() in apps/owner-web/lib/company-rules.ts: every payment of a company pays
-- off its oldest credit sales first; returns only what is still unpaid, oldest first. Balance = sum(unpaid).
create or replace function public.company_unpaid_lots(p_station uuid)
returns table (company_account_id uuid, at timestamptz, unpaid numeric)
language sql stable security invoker set search_path = public, pg_temp
as $$
  with paid as (
    select c.id, coalesce((select sum(p.amount) from public.company_payments p where p.company_account_id = c.id), 0) as total
      from public.company_accounts c
     where c.station_id = p_station
  ), running as (
    select s.company_account_id, s.received_at, s.amount,
           sum(s.amount) over (partition by s.company_account_id order by s.received_at, s.id) as cum
      from public.sales s
      join paid on paid.id = s.company_account_id
     where s.station_id = p_station and s.payment_method = 'credit' and s.status <> 'voided'
  )
  select r.company_account_id, r.received_at, least(r.amount, r.cum - paid.total)
    from running r join paid on paid.id = r.company_account_id
   where r.cum > paid.total
   order by r.company_account_id, r.received_at;
$$;

-- O5 individuals: customers with invoices at this station, biggest first.
create or replace function public.station_customer_totals(p_station uuid, p_limit integer default 200)
returns table (customer_id uuid, full_name text, phone text, invoice_count bigint, total numeric)
language sql stable security invoker set search_path = public, pg_temp
as $$
  select i.customer_id, c.full_name, c.phone, count(*), coalesce(sum(s.amount), 0)
    from public.invoices i
    join public.customers c on c.id = i.customer_id
    left join public.sales s on s.id = i.sale_id
   where i.station_id = p_station and i.customer_id is not null
   group by i.customer_id, c.full_name, c.phone
   order by 5 desc
   limit least(greatest(coalesce(p_limit, 200), 1), 500);
$$;

-- O6 liters and amount per pump for shifts opened in [p_from, p_to).
create or replace function public.station_pump_sales(p_station uuid, p_from timestamptz, p_to timestamptz)
returns table (pump_number integer, liters numeric, amount numeric)
language sql stable security invoker set search_path = public, pg_temp
as $$
  select p.number, sum(s.liters), sum(s.amount)
    from public.shifts sh
    join public.shift_legs l on l.shift_id = sh.id
    join public.pumps p on p.id = l.pump_id
    join public.sales s on s.leg_id = l.id
   where sh.station_id = p_station and sh.opened_at >= p_from and sh.opened_at < p_to and s.status <> 'voided'
   group by p.number
   order by p.number;
$$;

-- O6 P&L inputs: posted ledger totals per account for local days [p_from_day, p_end_day], plus how many shift
-- entries touched the cash over/short accounts (4200, 5300) — the numbers loadReports() builds from journal_lines.
create or replace function public.station_ledger_totals(p_station uuid, p_from_day date, p_end_day date)
returns jsonb
language sql stable security invoker set search_path = public, pg_temp
as $$
  with lines as (
    select a.code, a.type::text as type, l.debit, l.credit, e.id as entry_id, e.source_table
      from public.journal_lines l
      join public.journal_entries e on e.id = l.entry_id
      join public.accounts a on a.id = l.account_id
     where e.station_id = p_station and e.status = 'posted' and e.entry_date between p_from_day and p_end_day
  )
  select jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'type', type, 'debit', debit, 'credit', credit) order by code)
                            from (select code, type, sum(debit) as debit, sum(credit) as credit from lines group by code, type) t), '[]'::jsonb),
    'shift_diff_entries', (select count(distinct entry_id) from lines where code in ('4200', '5300') and source_table = 'shifts')
  );
$$;

revoke all on function public.company_unpaid_lots(uuid) from public, anon;
revoke all on function public.station_customer_totals(uuid, integer) from public, anon;
revoke all on function public.station_pump_sales(uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.station_ledger_totals(uuid, date, date) from public, anon;
grant execute on function public.company_unpaid_lots(uuid) to authenticated;
grant execute on function public.station_customer_totals(uuid, integer) to authenticated;
grant execute on function public.station_pump_sales(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.station_ledger_totals(uuid, date, date) to authenticated;
