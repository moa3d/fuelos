-- FuelOS — scale review, step 2 (2026-12-18): evaluate auth.uid() once per query, not once per row.
-- Each policy keeps exactly the same rule; only auth.uid() becomes (select auth.uid()), which Postgres
-- runs once as an init plan (Supabase advisor lint 0003 auth_rls_initplan). Who can see what does not change.
alter policy grants_create on public.access_grants with check ((is_platform_staff() AND (user_id = (select auth.uid())) AND (expires_at <= (now() + '24:00:00'::interval))));
alter policy grants_read on public.access_grants using (((user_id = (select auth.uid())) OR is_owner(station_id) OR is_platform_staff()));
alter policy approvals_read on public.approval_requests using (((requested_by = (select auth.uid())) OR is_station_staff(station_id)));
alter policy complaints_create on public.complaints with check (((customer_id = (select auth.uid())) AND (status = 'open'::complaint_status)));
alter policy complaints_read on public.complaints using (((customer_id = (select auth.uid())) OR has_station_role(station_id, ARRAY['owner'::member_role, 'shift_manager'::member_role]) OR (is_platform_staff() AND (status = 'escalated'::complaint_status))));
alter policy customer_self on public.customers using ((id = (select auth.uid()))) with check ((id = (select auth.uid())));
alter policy devices_register on public.devices with check ((is_station_member(station_id) AND (registered_by = (select auth.uid()))));
alter policy expenses_draft_write on public.expenses with check ((has_station_role(station_id, ARRAY['owner'::member_role, 'accountant'::member_role]) AND (status = 'draft'::entry_status) AND (created_by = (select auth.uid()))));
alter policy invoice_corrections_read on public.invoice_corrections using ((EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_corrections.invoice_id) AND ((i.customer_id = (select auth.uid())) OR is_station_staff(i.station_id))))));
alter policy invoice_corrections_write on public.invoice_corrections with check (((created_by = (select auth.uid())) AND (EXISTS ( SELECT 1
   FROM invoices i
  WHERE ((i.id = invoice_corrections.invoice_id) AND has_station_role(i.station_id, ARRAY['owner'::member_role, 'accountant'::member_role]))))));
alter policy invoices_read on public.invoices using (((customer_id = (select auth.uid())) OR is_station_staff(station_id) OR (EXISTS ( SELECT 1
   FROM sales s
  WHERE ((s.id = invoices.sale_id) AND (s.created_by = (select auth.uid())))))));
alter policy entries_manual_draft on public.journal_entries with check ((has_station_role(station_id, ARRAY['owner'::member_role, 'accountant'::member_role]) AND (status = 'draft'::entry_status) AND (created_by = (select auth.uid()))));
alter policy leg_readings_read on public.leg_readings using ((EXISTS ( SELECT 1
   FROM (shift_legs l
     JOIN shifts s ON ((s.id = l.shift_id)))
  WHERE ((l.id = leg_readings.leg_id) AND ((s.attendant_id = (select auth.uid())) OR is_station_staff(s.station_id))))));
alter policy loyalty_read on public.loyalty_ledger using (((customer_id = (select auth.uid())) OR is_finance(station_id)));
alter policy staff_self_read on public.platform_staff using (((user_id = (select auth.uid())) OR is_platform_staff()));
alter policy availability_write on public.product_availability using (has_station_role(station_id, ARRAY['owner'::member_role, 'shift_manager'::member_role])) with check ((has_station_role(station_id, ARRAY['owner'::member_role, 'shift_manager'::member_role]) AND (updated_by = (select auth.uid()))));
alter policy reward_redemptions_read on public.reward_redemptions using (((customer_id = (select auth.uid())) OR is_finance(station_id)));
alter policy sales_read on public.sales using (((created_by = (select auth.uid())) OR (customer_id = (select auth.uid())) OR is_station_staff(station_id)));
alter policy legs_read on public.shift_legs using ((EXISTS ( SELECT 1
   FROM shifts s
  WHERE ((s.id = shift_legs.shift_id) AND ((s.attendant_id = (select auth.uid())) OR is_station_staff(s.station_id))))));
alter policy shifts_read on public.shifts using (((attendant_id = (select auth.uid())) OR is_station_staff(station_id)));
alter policy tickets_open on public.support_tickets with check (((opened_by = (select auth.uid())) AND ((station_id IS NULL) OR is_station_member(station_id))));
alter policy tickets_read on public.support_tickets using ((is_platform_staff() OR (opened_by = (select auth.uid())) OR ((station_id IS NOT NULL) AND is_owner(station_id))));
alter policy vehicles_customer on public.vehicles using ((customer_id = (select auth.uid()))) with check ((customer_id = (select auth.uid())));
