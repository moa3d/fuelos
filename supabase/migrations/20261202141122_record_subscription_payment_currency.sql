-- C1b: manual payments are recorded in the subscription plan's currency (same 5-argument signature as before).
create or replace function public.record_subscription_payment(
  p_subscription uuid, p_amount numeric, p_method text, p_note text default null, p_renews_at date default null)
 returns uuid language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare sub subscriptions; v_until date; v_id uuid; v_cur char(3);
begin
  if not is_platform_admin() then
    raise exception using errcode = '42501', message = 'FUELOS_PERMISSION_DENIED';
  end if;
  select * into sub from subscriptions where id = p_subscription for update;
  if sub.id is null then
    raise exception using errcode = 'P0001', message = 'FUELOS_NOT_FOUND', detail = 'subscription';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'amount';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'card', 'other') then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'method';
  end if;
  v_cur := coalesce((select currency from plans where id = sub.plan_id), 'USD');
  v_until := coalesce(p_renews_at, (greatest(coalesce(sub.renews_at, current_date), current_date) + interval '1 month')::date);
  if v_until <= current_date then
    raise exception using errcode = 'P0001', message = 'FUELOS_BAD_REQUEST', detail = 'renews_at must be in the future';
  end if;

  insert into subscription_payments (subscription_id, amount, method, renews_at, note, recorded_by, currency)
  values (p_subscription, p_amount, p_method, v_until, nullif(trim(p_note), ''), auth.uid(), v_cur) returning id into v_id;
  update subscriptions set status = 'active', renews_at = v_until where id = p_subscription;
  insert into audit_log (actor_id, action, entity, entity_id, before, after, reason)
  values (auth.uid(), 'record_subscription_payment', 'subscriptions', p_subscription::text,
          jsonb_build_object('status', sub.status, 'renews_at', sub.renews_at),
          jsonb_build_object('status', 'active', 'renews_at', v_until, 'payment_id', v_id, 'amount', p_amount,
                             'method', p_method, 'currency', v_cur),
          nullif(trim(p_note), ''));
  return v_id;
end $function$;
