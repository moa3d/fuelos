-- FuelOS — indexes for the read paths that grow with use (scale review, step 1, 2026-12-18).
-- Chosen from the Supabase performance advisor (unindexed foreign keys) and the app's list screens
-- (newest-first lists per station / per customer). Deliberately NOT indexed: the audit "who did it" columns
-- (created_by, decided_by, updated_by, recorded_by, issued_by, published_by, changed_by, measured_by,
-- registered_by, closed_by, assignee_id, author_id) — they are only read when a user account is deleted,
-- and every index slows every insert.

-- worker app + owner dashboard: sales and shifts per station, newest first
create index if not exists sales_station_received_idx on public.sales (station_id, received_at desc);
create index if not exists sales_vehicle_idx on public.sales (vehicle_id) where vehicle_id is not null;
create index if not exists sales_driver_idx on public.sales (driver_id) where driver_id is not null;
create index if not exists shifts_station_opened_idx on public.shifts (station_id, opened_at desc);
create index if not exists shifts_attendant_idx on public.shifts (attendant_id);
create index if not exists shift_legs_pump_idx on public.shift_legs (station_id, pump_id);
create index if not exists leg_readings_nozzle_idx on public.leg_readings (nozzle_id);

-- customer app: my invoices, my points, my complaints, my vehicles
create index if not exists invoices_customer_issued_idx on public.invoices (customer_id, issued_at desc) where customer_id is not null;
create index if not exists loyalty_ledger_customer_station_idx on public.loyalty_ledger (customer_id, station_id);
create index if not exists loyalty_ledger_station_created_idx on public.loyalty_ledger (station_id, created_at desc);
create index if not exists loyalty_ledger_invoice_idx on public.loyalty_ledger (invoice_id) where invoice_id is not null;
create index if not exists complaints_customer_created_idx on public.complaints (customer_id, created_at desc) where customer_id is not null;
create index if not exists complaints_invoice_idx on public.complaints (invoice_id) where invoice_id is not null;
create index if not exists complaint_messages_complaint_idx on public.complaint_messages (complaint_id, created_at);
create index if not exists vehicles_customer_idx on public.vehicles (customer_id) where customer_id is not null;
create index if not exists vehicles_company_idx on public.vehicles (company_account_id) where company_account_id is not null;
create index if not exists reward_redemptions_tier_idx on public.reward_redemptions (tier_id);
create index if not exists reward_redemptions_ledger_idx on public.reward_redemptions (ledger_id) where ledger_id is not null;
create index if not exists reward_tier_codes_station_idx on public.reward_tier_codes (station_id);

-- owner dashboard: stock, deliveries, expenses, companies, devices
create index if not exists nozzles_pump_idx on public.nozzles (station_id, pump_id);
create index if not exists nozzles_tank_idx on public.nozzles (station_id, tank_id);
create index if not exists tanks_product_idx on public.tanks (station_id, product_id);
create index if not exists fuel_deliveries_station_received_idx on public.fuel_deliveries (station_id, received_at desc);
create index if not exists fuel_deliveries_tank_idx on public.fuel_deliveries (station_id, tank_id);
create index if not exists inventory_movements_station_created_idx on public.inventory_movements (station_id, created_at desc);
create index if not exists tank_measurements_station_measured_idx on public.tank_measurements (station_id, measured_at desc);
create index if not exists tank_measurements_tank_idx on public.tank_measurements (station_id, tank_id);
create index if not exists expenses_station_date_idx on public.expenses (station_id, expense_date desc);
create index if not exists company_drivers_company_idx on public.company_drivers (company_account_id);
create index if not exists company_payments_company_received_idx on public.company_payments (company_account_id, received_at desc);
create index if not exists devices_station_idx on public.devices (station_id);

-- admin app: subscriptions, support
create index if not exists subscriptions_org_idx on public.subscriptions (organization_id);
create index if not exists subscriptions_plan_idx on public.subscriptions (plan_id);
create index if not exists mrr_snapshots_org_idx on public.mrr_snapshots (organization_id);
create index if not exists support_tickets_station_created_idx on public.support_tickets (station_id, created_at desc);
create index if not exists access_grants_station_idx on public.access_grants (station_id);
create index if not exists access_grants_user_idx on public.access_grants (user_id);
create index if not exists access_grants_ticket_idx on public.access_grants (ticket_id);
