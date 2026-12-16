import { parseTiers, type Reward } from "./rewards-rules";
import { supabase } from "./supabase";

export async function loadStationRewards(stationId: string): Promise<Reward[]> {
  const { data, error } = await supabase()
    .from("reward_tiers")
    .select("id, title, points_threshold")
    .eq("station_id", stationId)
    .eq("is_active", true)
    .order("points_threshold")
    .abortSignal(AbortSignal.timeout(20_000));
  if (error) throw error;
  return parseTiers(data);
}
