-- internal helpers run inside SECURITY DEFINER functions (owner rights); clients must not call them as RPCs.
-- feature_ok / feature_visible / has_open_shift stay executable because RLS policies call them with the caller's rights.
revoke execute on function public.station_has_feature(uuid, text), public.org_has_feature(uuid, text),
  public.require_feature(uuid, text), public.require_any_feature(uuid, text[]),
  public.require_feature_at(uuid, text, timestamptz), public.require_multi_station(uuid),
  public.fn_seed_station_features() from public, anon, authenticated;
