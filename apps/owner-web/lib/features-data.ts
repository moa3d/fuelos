// Supabase calls for feature-switch data.
import type { SectionKey } from "@fuelos/core";
import { supabase } from "./supabase.ts";

/**
 * Loads the active sections for a station from the my_station_features RPC.
 * Returns a Set<SectionKey> of the active section keys (including "multi_station" if set).
 * Throws on failure.
 */
export async function loadMyFeatures(stationId: string): Promise<Set<SectionKey>> {
  const { data, error } = await supabase().rpc("my_station_features", { p_station: stationId });
  if (error) throw new Error(error.message);
  const keys: SectionKey[] = Array.isArray(data) ? (data as string[]).filter(isKnownKey) : [];
  return new Set(keys);
}

const KNOWN_KEYS = new Set<string>([
  "publish", "offers", "sales", "inventory", "debts", "accounting", "reports", "loyalty", "multi_station",
]);

function isKnownKey(k: string): k is SectionKey {
  return KNOWN_KEYS.has(k);
}
