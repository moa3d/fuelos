
-- New functions default to EXECUTE granted to PUBLIC (which includes
-- anon). Existing owner/staff-gated RPCs in this project explicitly
-- revoke that; match the same convention here. Each function already
-- rejects a null auth.uid() safely, but this closes the gap cleanly
-- rather than relying on that as the only guard.
revoke execute on function public.create_station_promo(uuid, text, text, timestamptz) from public;
revoke execute on function public.end_station_promo(uuid) from public;
revoke execute on function public.subscribe_owner_push(text, text, text) from public;
revoke execute on function public.unsubscribe_owner_push(text) from public;
revoke execute on function public.subscribe_customer_push(text, text, text) from public;
revoke execute on function public.unsubscribe_customer_push(text) from public;
revoke execute on function public.dispatch_push_event() from public;
revoke execute on function public.cleanup_owner_push_on_membership_change() from public;

grant execute on function public.create_station_promo(uuid, text, text, timestamptz) to authenticated;
grant execute on function public.end_station_promo(uuid) to authenticated;
grant execute on function public.subscribe_owner_push(text, text, text) to authenticated;
grant execute on function public.unsubscribe_owner_push(text) to authenticated;
grant execute on function public.subscribe_customer_push(text, text, text) to authenticated;
grant execute on function public.unsubscribe_customer_push(text) to authenticated;
