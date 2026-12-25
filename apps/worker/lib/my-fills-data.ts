// The attendant's own fills for «اليوم» / «آخر 30 يوماً» (my_fills RPC) — read-only, own data only.
// The current-shift tab never touches this file; it reads the outbox directly (lib/sales.ts) and
// must never wait for the network.
import { dataError } from "@fuelos/core";
import { parseMyFillsResponse, type MyFillsResult } from "./my-fills-rules.ts";
import { supabase } from "./supabase.ts";

export type FillsPeriod = "today" | "30days";

const signal = () => AbortSignal.timeout(15_000);

export async function loadMyFills(
  stationId: string, period: FillsPeriod, cursor?: { beforeAt: string; beforeId: string },
): Promise<MyFillsResult> {
  const { data, error } = await supabase()
    .rpc("my_fills", {
      p_station: stationId, p_period: period,
      p_before_at: cursor?.beforeAt ?? null, p_before_id: cursor?.beforeId ?? null,
    })
    .abortSignal(signal());
  if (error) throw dataError(error);
  return parseMyFillsResponse(data);
}
