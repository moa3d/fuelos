// Data for /stations «كل محطاتي». One RPC, one request: my_stations_overview(p_period) already checks
// permissions and does the same math as the per-station dashboard (station_attendant_totals), so the
// app never calls the per-station dashboard functions once per station (rejected approach in the spec).
import { dataError } from "@fuelos/core";
import { parseStationsOverview, type StationOverviewRow } from "./stations-overview-rules.ts";
import { supabase } from "./supabase";

export type Period = "today" | "yesterday" | "week" | "month";

const signal = () => AbortSignal.timeout(20_000);

export async function loadStationsOverview(period: Period): Promise<StationOverviewRow[]> {
  const { data, error } = await supabase()
    .rpc("my_stations_overview", { p_period: period })
    .abortSignal(signal());
  if (error) throw dataError(error);
  return parseStationsOverview(data ?? []);
}
