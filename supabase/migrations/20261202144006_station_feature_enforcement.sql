-- C3: enforce the section switches in the database (restrictive RLS policies + section RPC guards).
-- Everything is switched ON for existing stations (C2 seed), so this changes no behaviour until a switch is turned off.

-- ---------- extra helpers ----------
create function public.has_open_shift(p_station uuid) returns boolean
 language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select exists (select 1 from shifts s
                  where s.station_id = p_station and s.attendant_id = auth.uid() and s.status in ('open', 'reopened'));
$$;

-- like require_feature, but an operation the device recorded BEFORE the switch was turned off may still sync (7 days)
create function public.require_feature_at(p_station uuid, p_feature text, p_at timestamptz) returns void
 language plpgsql stable security definer set search_path to 'public', 'pg_temp' as $$
begin
  if p_station is null or public.feature_ok(p_station, p_feature) then return; end if;
  if p_at is not null and exists (
       select 1 from station_features f
        where f.station_id = p_station and f.feature = p_feature and not f.enabled
          and p_at < f.changed_at and now() < f.changed_at + interval '7 days') then
    return;
  end if;
  raise exception using errcode = 'P0001', message = 'FUELOS_FEATURE_DISABLED', detail = p_feature;
end $$;

revoke all on function public.has_open_shift(uuid), public.require_feature_at(uuid, text, timestamptz) from public, anon;
grant execute on function public.has_open_shift(uuid), public.require_feature_at(uuid, text, timestamptz) to authenticated;
grant execute on function public.has_open_shift(uuid) to anon;

-- ---------- restrictive policies ----------
-- sales: shifts, legs, readings, sales, invoices, approvals, devices (an attendant keeps access to his own open shift)
create policy feature_gate on public.shifts as restrictive for all
  using (public.feature_ok(station_id, 'sales') or public.has_open_shift(station_id));
create policy feature_gate on public.shift_legs as restrictive for all
  using (public.feature_ok(station_id, 'sales') or public.has_open_shift(station_id));
create policy feature_gate on public.leg_readings as restrictive for all
  using (exists (select 1 from public.shift_legs l where l.id = leg_readings.leg_id
                  and (public.feature_ok(l.station_id, 'sales') or public.has_open_shift(l.station_id))));
create policy feature_gate on public.sales as restrictive for all
  using (public.feature_ok(station_id, 'sales') or public.has_open_shift(station_id));
create policy feature_gate on public.invoices as restrictive for all
  using (public.feature_ok(station_id, 'sales') or public.has_open_shift(station_id));
create policy feature_gate on public.approval_requests as restrictive for all
  using (public.feature_ok(station_id, case when type::text = 'stock_adjustment' then 'inventory' else 'sales' end));
create policy feature_gate on public.devices as restrictive for all
  using (public.feature_ok(station_id, 'sales'));

-- inventory
create policy feature_gate on public.tank_measurements as restrictive for all using (public.feature_ok(station_id, 'inventory'));
create policy feature_gate on public.fuel_deliveries    as restrictive for all using (public.feature_ok(station_id, 'inventory'));
create policy feature_gate on public.inventory_movements as restrictive for all using (public.feature_ok(station_id, 'inventory'));

-- debts
create policy feature_gate on public.company_accounts as restrictive for all using (public.feature_ok(station_id, 'debts'));
create policy feature_gate on public.company_drivers as restrictive for all
  using (exists (select 1 from public.company_accounts c where c.id = company_drivers.company_account_id and public.feature_ok(c.station_id, 'debts')));
create policy feature_gate on public.company_payments as restrictive for all
  using (exists (select 1 from public.company_accounts c where c.id = company_payments.company_account_id and public.feature_ok(c.station_id, 'debts')));

-- accounting
create policy feature_gate on public.accounts           as restrictive for all using (public.feature_ok(station_id, 'accounting'));
create policy feature_gate on public.accounting_periods as restrictive for all using (public.feature_ok(station_id, 'accounting'));
create policy feature_gate on public.journal_entries    as restrictive for all using (public.feature_ok(station_id, 'accounting'));
create policy feature_gate on public.journal_lines      as restrictive for all using (public.feature_ok(station_id, 'accounting'));
create policy feature_gate on public.expenses           as restrictive for all using (public.feature_ok(station_id, 'accounting'));
create policy feature_gate on public.suppliers          as restrictive for all using (public.feature_ok(station_id, 'accounting'));

-- loyalty and offers: also hidden from customers while off
create policy feature_gate on public.loyalty_programs as restrictive for all using (public.feature_visible(station_id, 'loyalty'));
create policy feature_gate on public.reward_tiers     as restrictive for all using (public.feature_visible(station_id, 'loyalty'));
create policy feature_gate on public.loyalty_ledger   as restrictive for all using (public.feature_visible(station_id, 'loyalty'));
create policy feature_gate on public.offers           as restrictive for all using (public.feature_visible(station_id, 'offers'));

-- publish: live status and availability (prices stay readable: the sales section needs them)
create policy feature_gate on public.station_live_status as restrictive for all using (public.feature_visible(station_id, 'publish'));
create policy feature_gate on public.product_availability as restrictive for all using (public.feature_ok(station_id, 'publish'));

-- ---------- public view ----------
create or replace view public.public_station_prices as
 SELECT s.id AS station_id, s.name AS station_name, s.city, s.currency_code, p.id AS product_id, p.name AS product_name,
        cp.price, cp.effective_at AS price_updated_at, pa.status AS availability, pa.source AS availability_source,
        pa.updated_at AS availability_updated_at, s.lat, s.lng
   FROM stations s
     JOIN products p ON p.station_id = s.id AND p.is_active
     LEFT JOIN LATERAL ( SELECT pr.price, pr.effective_at FROM prices pr
                          WHERE pr.station_id = s.id AND pr.product_id = p.id AND pr.effective_at <= now()
                          ORDER BY pr.effective_at DESC LIMIT 1) cp ON true
     LEFT JOIN product_availability pa ON pa.station_id = s.id AND pa.product_id = p.id
  WHERE s.status = 'active'::station_status AND public.station_has_feature(s.id, 'publish');

-- ---------- RPC guards ----------
-- Anchors are matched whitespace-insensitively (CRLF checkouts of earlier migrations store their bodies with \r\n)
-- and must match exactly once, so a drifted function fails the migration loudly instead of silently staying unguarded.
create function pg_temp.patch_fn(p_sig text, p_from text, p_to text) returns void language plpgsql as $$
declare d text; re text; n int;
begin
  d := pg_get_functiondef(p_sig::regprocedure);
  p_from := btrim(p_from, E' \t\r\n');   -- the match must not swallow the newline before the anchor (it may end a -- comment)
  p_to   := ltrim(p_to, E' \t\r\n');
  re := regexp_replace(p_from, '([\\^$.|?*+()\[\]{}])', '\\\1', 'g');
  re := regexp_replace(re, '\s+', '\\s+', 'g');
  select count(*) into n from regexp_matches(d, re, 'g');
  if n <> 1 then raise exception 'patch % anchor count = % for [%]', p_sig, n, left(p_from, 70); end if;
  execute regexp_replace(d, re, replace(replace(p_to, '\', '\\'), '&', '\&'));
end $$;

-- sales
select pg_temp.patch_fn('public.open_shift(uuid,uuid,uuid,numeric,jsonb,text,text,timestamptz)',
  E'  begin\n    insert into shifts (id, station_id, attendant_id',
  E'  perform public.require_feature_at(v_station, ''sales'', v_at);\n  begin\n    insert into shifts (id, station_id, attendant_id');
select pg_temp.patch_fn('public.record_sale(uuid,uuid,uuid,uuid,numeric,numeric,payment_method,uuid,uuid,uuid,uuid,integer,boolean,text,timestamptz)',
  E'  if p_method = ''credit'' then\n',
  E'  if p_method = ''credit'' then\n    perform public.require_feature_at(sh.station_id, ''debts'', p_client_created_at);\n');
select pg_temp.patch_fn('public.decide_approval(uuid,boolean,text,text)',
  E'  if coalesce(trim(p_note), '''') = '''' and not p_approve then',
  E'  perform public.require_feature(ar.station_id, case when ar.type::text = ''stock_adjustment'' then ''inventory'' else ''sales'' end);\n  if coalesce(trim(p_note), '''') = '''' and not p_approve then');
select pg_temp.patch_fn('public.decide_approval(uuid,boolean,text,text)',
  E'       and not exists (select 1 from loyalty_ledger l where l.invoice_id = i.id);',
  E'       and public.station_has_feature(sh.station_id, ''loyalty'')\n       and not exists (select 1 from loyalty_ledger l where l.invoice_id = i.id);');
select pg_temp.patch_fn('public.reopen_shift(uuid,text)',
  E'  perform require_role(sh.station_id, array[''owner'']::member_role[]);\n  if coalesce(trim(p_reason), '''') = '''' then',
  E'  perform require_role(sh.station_id, array[''owner'']::member_role[]);\n  perform public.require_feature(sh.station_id, ''sales'');\n  if coalesce(trim(p_reason), '''') = '''' then');
select pg_temp.patch_fn('public.reopen_shift(uuid,text)',
  E'      perform reverse_journal_entry(e.id, ''إعادة فتح المناوبة: '' || p_reason);',
  E'      perform set_config(''fuelos.internal'', ''reopen_shift'', true);\n      perform reverse_journal_entry(e.id, ''إعادة فتح المناوبة: '' || p_reason);\n      perform set_config(''fuelos.internal'', '''', true);');
select pg_temp.patch_fn('public.record_invoice_correction(uuid,text,numeric)',
  E'  perform require_role(i.station_id, array[''owner'', ''accountant'']::member_role[]);\n  if coalesce(trim(p_reason), '''') = '''' then',
  E'  perform require_role(i.station_id, array[''owner'', ''accountant'']::member_role[]);\n  perform public.require_feature(i.station_id, ''sales'');\n  if coalesce(trim(p_reason), '''') = '''' then');
select pg_temp.patch_fn('public.pump_board(uuid)',
  E'  perform require_role(p_station, array[''attendant'', ''shift_manager'', ''owner'', ''accountant'']::member_role[]);',
  E'  perform require_role(p_station, array[''attendant'', ''shift_manager'', ''owner'', ''accountant'']::member_role[]);\n  perform public.require_feature(p_station, ''sales'');');
select pg_temp.patch_fn('public.lookup_customer_for_sale(uuid,text)',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'', ''attendant'']::member_role[]);\n  if length(q) < 6 then return null; end if;',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'', ''attendant'']::member_role[]);\n  perform public.require_feature(p_station, ''sales'');\n  if length(q) < 6 then return null; end if;');
select pg_temp.patch_fn('public.lookup_customer_for_sale(uuid,text)',
  E'where customer_id = c.id and station_id = p_station), 0));',
  E'where customer_id = c.id and station_id = p_station and public.station_has_feature(p_station, ''loyalty'')), 0));');
select pg_temp.patch_fn('public.issue_device_credential(uuid,text,text)',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'']::member_role[]);\n  if coalesce(trim(p_device_id), '''') = '''' then',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'']::member_role[]);\n  perform public.require_feature(p_station, ''sales'');\n  if coalesce(trim(p_device_id), '''') = '''' then');
select pg_temp.patch_fn('public.station_devices(uuid)',
  E'  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      ''device_id'', d.id,',
  E'  perform public.require_feature(p_station, ''sales'');\n  return coalesce((\n    select jsonb_agg(jsonb_build_object(\n      ''device_id'', d.id,');
select pg_temp.patch_fn('public.device_roster(text,text)',
  E'  return jsonb_build_object(\n    ''ok'', true,',
  E'  if not public.station_has_feature(v_station, ''sales'') then\n    return jsonb_build_object(''ok'', false, ''code'', ''FUELOS_SALES_NOT_ENABLED'');\n  end if;\n  return jsonb_build_object(\n    ''ok'', true,');
-- the dashboard is always available but shows no figures for a locked section
select pg_temp.patch_fn('public.dashboard_summary(uuid,timestamptz,timestamptz)',
  E'  for s in select id, status from shifts where station_id = p_station and opened_at >= p_from and opened_at < p_to loop',
  E'  for s in select id, status from shifts where station_id = p_station and opened_at >= p_from and opened_at < p_to\n                and public.feature_ok(p_station, ''sales'') loop');
select pg_temp.patch_fn('public.dashboard_summary(uuid,timestamptz,timestamptz)',
  E'     and l.ended_at is null and x.status <> ''voided'';',
  E'     and l.ended_at is null and x.status <> ''voided'' and public.feature_ok(p_station, ''sales'');');
select pg_temp.patch_fn('public.dashboard_summary(uuid,timestamptz,timestamptz)',
  E'             and l.ended_at is not null and lr.closing_reading is not null',
  E'             and l.ended_at is not null and lr.closing_reading is not null and public.feature_ok(p_station, ''sales'')');
select pg_temp.patch_fn('public.dashboard_summary(uuid,timestamptz,timestamptz)',
  E'  if v_finance then',
  E'  if v_finance and public.feature_ok(p_station, ''accounting'') then');

-- inventory
select pg_temp.patch_fn('public.record_fuel_delivery(uuid,uuid,numeric,numeric,numeric,uuid,text,text)',
  E'  perform require_role(p_station, array[''owner'', ''accountant'', ''shift_manager'']::member_role[]);\n  insert into fuel_deliveries',
  E'  perform require_role(p_station, array[''owner'', ''accountant'', ''shift_manager'']::member_role[]);\n  perform public.require_feature(p_station, ''inventory'');\n  insert into fuel_deliveries');
select pg_temp.patch_fn('public.record_tank_measurement(uuid,numeric,text)',
  E'  perform require_role(t.station_id, array[''owner'', ''shift_manager'']::member_role[]);\n  v_book := tank_book_l(p_tank);',
  E'  perform require_role(t.station_id, array[''owner'', ''shift_manager'']::member_role[]);\n  perform public.require_feature(t.station_id, ''inventory'');\n  v_book := tank_book_l(p_tank);');

-- debts
select pg_temp.patch_fn('public.record_company_payment(uuid,numeric,cash_source,text)',
  E'  perform require_role(c.station_id, array[''owner'', ''accountant'']::member_role[]);\n  insert into company_payments',
  E'  perform require_role(c.station_id, array[''owner'', ''accountant'']::member_role[]);\n  perform public.require_feature(c.station_id, ''debts'');\n  insert into company_payments');
select pg_temp.patch_fn('public.lookup_company_for_sale(uuid,text)',
  E'  select jsonb_build_object(\n           ''company_id'', c.id, ''name'', c.name, ''status'', c.status,',
  E'  perform public.require_feature(p_station, ''debts'');\n  select jsonb_build_object(\n           ''company_id'', c.id, ''name'', c.name, ''status'', c.status,');

-- accounting (automatic postings through post_entry are not gated)
select pg_temp.patch_fn('public.post_expense(uuid)',
  E'  perform require_role(ex.station_id, array[''owner'', ''accountant'']::member_role[]);\n  if ex.status = ''posted''',
  E'  perform require_role(ex.station_id, array[''owner'', ''accountant'']::member_role[]);\n  perform public.require_feature(ex.station_id, ''accounting'');\n  if ex.status = ''posted''');
select pg_temp.patch_fn('public.close_period(uuid)',
  E'  perform require_role(p.station_id, array[''owner'']::member_role[]);\n  update accounting_periods',
  E'  perform require_role(p.station_id, array[''owner'']::member_role[]);\n  perform public.require_feature(p.station_id, ''accounting'');\n  update accounting_periods');
select pg_temp.patch_fn('public.open_next_period(uuid)',
  E'  perform require_role(p_station, array[''owner'', ''accountant'']::member_role[]);\n  select max(ends_on)',
  E'  perform require_role(p_station, array[''owner'', ''accountant'']::member_role[]);\n  perform public.require_feature(p_station, ''accounting'');\n  select max(ends_on)');
select pg_temp.patch_fn('public.reverse_journal_entry(uuid,text)',
  E'  perform require_role(e.station_id, array[''owner'', ''accountant'']::member_role[]);\n  if coalesce(trim(p_reason), '''') = '''' then',
  E'  perform require_role(e.station_id, array[''owner'', ''accountant'']::member_role[]);\n  if coalesce(current_setting(''fuelos.internal'', true), '''') <> ''reopen_shift'' then\n    perform public.require_feature(e.station_id, ''accounting'');\n  end if;\n  if coalesce(trim(p_reason), '''') = '''' then');

-- offers
select pg_temp.patch_fn('public.create_station_promo(uuid,text,text,timestamptz)',
  E'  perform require_role(p_station, array[''owner'',''shift_manager'']::member_role[]);\n\n  if coalesce(btrim(p_title)',
  E'  perform require_role(p_station, array[''owner'',''shift_manager'']::member_role[]);\n  perform public.require_feature(p_station, ''offers'');\n\n  if coalesce(btrim(p_title)');
select pg_temp.patch_fn('public.end_station_promo(uuid)',
  E'  perform require_role(p_station, array[''owner'',''shift_manager'']::member_role[]);\n\n  update station_promos set ended_at = now()\n   where station_id = p_station and ended_at is null\n   returning id into v_id;',
  E'  perform require_role(p_station, array[''owner'',''shift_manager'']::member_role[]);\n  perform public.require_feature(p_station, ''offers'');\n\n  update station_promos set ended_at = now()\n   where station_id = p_station and ended_at is null\n   returning id into v_id;');
select pg_temp.patch_fn('public.station_active_promo(uuid)',
  E'     where station_id = p_station and ended_at is null',
  E'     where station_id = p_station and ended_at is null and public.station_has_feature(p_station, ''offers'')');

-- publish
select pg_temp.patch_fn('public.publish_price(uuid,uuid,numeric,timestamptz)',
  E'  perform require_role(p_station, array[''owner'']::member_role[]);\n  insert into prices',
  E'  perform require_role(p_station, array[''owner'']::member_role[]);\n  perform public.require_any_feature(p_station, array[''publish'', ''sales'']);\n  insert into prices');
select pg_temp.patch_fn('public.set_station_status(uuid,boolean,text)',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'', ''attendant'']::member_role[]);\n  if p_open is null and p_crowd is null then',
  E'  perform require_role(p_station, array[''owner'', ''shift_manager'', ''attendant'']::member_role[]);\n  perform public.require_feature(p_station, ''publish'');\n  if p_open is null and p_crowd is null then');
select pg_temp.patch_fn('public.station_live_row(uuid)',
  E'    select title, description, ends_at from station_promos\n     where station_id = p_station and ended_at is null',
  E'    select title, description, ends_at from station_promos\n     where station_id = p_station and ended_at is null and public.station_has_feature(p_station, ''offers'')');
select pg_temp.patch_fn('public.station_live_row(uuid)',
  E'    from s, o;',
  E'    from s, o\n   where public.feature_visible(p_station, ''publish'');');
select pg_temp.patch_fn('public.public_stations()',
  E'   where s.status = ''active'';',
  E'   where s.status = ''active'' and public.station_has_feature(s.id, ''publish'');');
