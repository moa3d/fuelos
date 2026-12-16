// Data layer for the redeem_reward RPC — requires network.
// Never call this from the sale form or outbox; redemption is a separate optional flow.
import { errorMessage } from "@fuelos/core";
import { supabase } from "./supabase.ts";
import { parseRedeemResult, type RedeemResult } from "./reward-rules.ts";

export async function redeemReward(
  stationId: string,
  customerId: string,
  tierId: string,
  requestId: string,
): Promise<{ ok: true; result: RedeemResult } | { ok: false; code: string | undefined; message: string }> {
  const { data, error } = await supabase()
    .rpc("redeem_reward", {
      p_station: stationId,
      p_customer: customerId,
      p_tier: tierId,
      p_request: requestId,
    })
    .abortSignal(AbortSignal.timeout(15_000));

  if (error) {
    const code =
      error.message?.startsWith("FUELOS_") ? error.message.trim()
      : error.code === "42501" ? "FUELOS_PERMISSION_DENIED"
      : undefined;
    return { ok: false, code, message: errorMessage(code) };
  }

  const result = parseRedeemResult(data);
  if (!result) {
    return { ok: false, code: undefined, message: errorMessage(undefined) };
  }

  return { ok: true, result };
}
