-- A station owner may edit his station's settings, but not its status (activation is a platform decision, see
-- admin_set_station_status) and not the organization it belongs to (that decides subscription and multi-station).
-- Column privileges are additive, so the table-level UPDATE has to go before listing the editable columns.
-- service_role and the SECURITY DEFINER functions (create_station, admin_create_station, ...) are unaffected.
revoke update on public.stations from authenticated;
grant update (name, address, city, lat, lng, timezone, currency_code, money_decimals, cash_tolerance,
              stock_tolerance_l, default_credit_limit, max_shift_hours, offline_max_ops)
  on public.stations to authenticated;
