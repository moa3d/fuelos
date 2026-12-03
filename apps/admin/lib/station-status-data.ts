// Data layer for admin_set_station_status RPC — changes a station's lifecycle status.
import { errorMessage } from "@fuelos/core";
import type { StationStatus } from "./stations-rules.ts";
import { supabase } from "./supabase.ts";
import type { Outcome } from "./subscriptions-data.ts";

const signal = () => AbortSignal.timeout(20_000);

export async function setAdminStationStatus(stationId: string, status: StationStatus): Promise<Outcome> {
  const { error } = await supabase()
    .rpc("admin_set_station_status", { p_station: stationId, p_status: status })
    .abortSignal(signal());
  if (!error) return { ok: true };
  const code = error.message?.startsWith("FUELOS_") ? error.message.trim() : undefined;
  if (code === "FUELOS_PERMISSION_DENIED") return { ok: false, message: errorMessage("FUELOS_PERMISSION_DENIED") };
  if (error.code === "42501") return { ok: false, message: errorMessage("FUELOS_PERMISSION_DENIED") };
  if (!error.message || error.message === "Failed to fetch") return { ok: false, message: "لا يوجد اتصال بالخادم" };
  return { ok: false, message: errorMessage(code) };
}
