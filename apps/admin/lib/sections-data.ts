// Data layer for per-station section switches (feature flags).
import { errorMessage, normalizeSections, type StationSection } from "@fuelos/core";
import { supabase } from "./supabase";
import type { Outcome } from "./subscriptions-data";

export type StationSectionsData = {
  sections: StationSection[];
  multiStation: boolean;
  suggested: StationSection[];
  plan: { name: string; price: string; currency: string } | null;
};

const signal = () => AbortSignal.timeout(20_000);

export async function loadStationSections(stationId: string): Promise<StationSectionsData> {
  const { data, error } = await supabase()
    .rpc("admin_station_features", { p_station: stationId })
    .abortSignal(signal());
  if (error) throw new Error(error.message);

  // data shape: { features: text[], suggested: text[], plan: { id, code, name, price, currency } | null }
  const raw = data as {
    features: string[];
    suggested: string[];
    plan: { id: string; code: string; name: string; price: string; currency: string } | null;
  } | null;

  const allFeatures: string[] = raw?.features ?? [];
  const multiStation = allFeatures.includes("multi_station");
  // Strip multi_station before normalizing into StationSection[]
  const sections = normalizeSections(allFeatures.filter((f) => f !== "multi_station"));
  const suggested = normalizeSections(raw?.suggested ?? []);
  const plan = raw?.plan
    ? { name: raw.plan.name, price: raw.plan.price, currency: raw.plan.currency }
    : null;

  return { sections, multiStation, suggested, plan };
}

export async function saveStationSections(stationId: string, sections: StationSection[]): Promise<Outcome> {
  const { error } = await supabase()
    .rpc("admin_set_station_features", { p_station: stationId, p_features: sections })
    .abortSignal(signal());
  if (!error) return { ok: true };
  const code = error.message?.startsWith("FUELOS_") ? error.message.trim() : undefined;
  if (code === "FUELOS_FEATURE_DEPENDENCY" || code === "FUELOS_PERMISSION_DENIED") {
    return { ok: false, message: errorMessage(code) };
  }
  if (error.code === "42501") return { ok: false, message: errorMessage("FUELOS_PERMISSION_DENIED") };
  if (!error.message || error.message === "Failed to fetch") {
    return { ok: false, message: "لا يوجد اتصال بالخادم" };
  }
  return { ok: false, message: errorMessage(code) };
}

export async function saveMultiStation(stationId: string, enabled: boolean): Promise<Outcome> {
  const { error } = await supabase()
    .rpc("admin_set_multi_station", { p_station: stationId, p_enabled: enabled })
    .abortSignal(signal());
  if (!error) return { ok: true };
  const code = error.message?.startsWith("FUELOS_") ? error.message.trim() : undefined;
  if (code === "FUELOS_PERMISSION_DENIED") {
    return { ok: false, message: errorMessage(code) };
  }
  if (error.code === "42501") return { ok: false, message: errorMessage("FUELOS_PERMISSION_DENIED") };
  if (!error.message || error.message === "Failed to fetch") {
    return { ok: false, message: "لا يوجد اتصال بالخادم" };
  }
  return { ok: false, message: errorMessage(code) };
}
