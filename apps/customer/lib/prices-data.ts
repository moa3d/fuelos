// C1 (guest price board). public_station_prices is an owner-rights view granted to anon — this works
// whether the visitor is signed in or not; no station scoping yet (lists every active station).
import { groupByStation, type PriceRow, type Station } from "./prices-rules";
import { supabase } from "./supabase";

const signal = () => AbortSignal.timeout(20_000);

export type PricesData = { stations: Station[]; fetchedAt: string };

export async function loadPrices(): Promise<PricesData> {
  // Try the cached route handler first (30 s ISR + CDN). Fall back to direct on any failure.
  try {
    const res = await fetch("/api/public/prices", { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const data: unknown = await res.json();
      return { stations: groupByStation((Array.isArray(data) ? data : []) as PriceRow[]), fetchedAt: new Date().toISOString() };
    }
  } catch {
    // network error or timeout — fall through to direct call
  }
  const { data, error } = await supabase()
    .from("public_station_prices")
    .select("station_id, station_name, city, currency_code, product_id, product_name, price, price_updated_at, availability, availability_source, availability_updated_at, lat, lng")
    .order("station_name")
    .order("product_name")
    .abortSignal(signal());
  if (error) throw new Error(error.message);
  return { stations: groupByStation((data ?? []) as PriceRow[]), fetchedAt: new Date().toISOString() };
}

// ---------- C2: one station's own page (guest-accessible, same view scoped to one station_id) ----------
export async function loadStationDetail(stationId: string): Promise<Station | null> {
  const { data, error } = await supabase()
    .from("public_station_prices")
    .select("station_id, station_name, city, currency_code, product_id, product_name, price, price_updated_at, availability, availability_source, availability_updated_at, lat, lng")
    .eq("station_id", stationId)
    .order("product_name")
    .abortSignal(signal());
  if (error) throw new Error(error.message);
  const stations = groupByStation((data ?? []) as PriceRow[]);
  return stations[0] ?? null;
}
