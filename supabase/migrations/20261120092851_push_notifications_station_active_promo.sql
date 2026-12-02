
-- station_live_row() is intentionally internal-only (no anon/authenticated
-- grant) -- it exposes live price/crowd data for ANY station regardless of
-- stations.status, and public_stations() is the only sanctioned public path
-- (filtered to status='active'). The owner-web promos tab needs to read its
-- own station's current promo directly, so give it a narrowly-scoped
-- function instead of widening station_live_row's grants.
--
-- The promo itself is meant to be fully public (goal 4 of the spec: visible
-- even to signed-out customers), so this one is safe to grant to anon too.
-- Same return shape as station_live_row's "offer" key, so client code that
-- already reads `data.offer` needs no change beyond the RPC name.
create or replace function public.station_active_promo(p_station uuid) returns jsonb
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $$
  select jsonb_build_object('offer', (
    select jsonb_build_object('title', title, 'description', description, 'endsAt', ends_at)
      from station_promos
     where station_id = p_station and ended_at is null
       and (ends_at is null or ends_at > now())
     limit 1
  ));
$$;

grant execute on function public.station_active_promo(uuid) to anon, authenticated;
