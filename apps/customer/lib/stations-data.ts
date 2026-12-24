// T1/T2 (guest directory + map). public_stations() is one RPC returning every active station with its live
// status already freshness-filtered server-side (supabase/migrations/20261111000200_station_live_status.sql)
// and its current prices/availability — anon-callable, same "no sign-in needed" pattern as prices-data.ts.
import { dataError } from "@fuelos/core";
import { parseStations, type DirectoryStation } from "./stations-rules";
import { supabase } from "./supabase";

const signal = () => AbortSignal.timeout(20_000);

export type StationsData = { stations: DirectoryStation[]; fetchedAt: string };

export async function loadStations(): Promise<StationsData> {
  // Try the cached route handler first (30 s ISR + CDN). Fall back to direct on any failure.
  try {
    const res = await fetch("/api/public/stations", { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const data: unknown = await res.json();
      return { stations: parseStations(data), fetchedAt: new Date().toISOString() };
    }
  } catch {
    // network error or timeout — fall through to direct call
  }
  const { data, error } = await supabase().rpc("public_stations").abortSignal(signal());
  if (error) throw dataError(error);
  return { stations: parseStations(data), fetchedAt: new Date().toISOString() };
}
