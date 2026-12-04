// C6 «مكافآتي والعروض». Points are earned per station (loyalty_ledger.station_id), and so are their value and
// tiers (loyalty_programs/reward_tiers — docs/briefs/06a, readable by anon/authenticated) — a customer's
// balance and next reward are compared against that same station's own program, one card per station where
// they have any points. Offers now come from public_stations() (live station offers) plus the legacy offers
// table as a fallback; station offers de-duplicate by stationId (promo wins). Redemptions are fetched from
// reward_redemptions; personalized eligibility (offers.rule) is still out of scope (docs/briefs/04g).
import { currencyLabel } from "./prices-rules";
import { nextTier, parseTiers, rewardViews, sortOffers, type OfferItem, type Reward, type RewardView } from "./rewards-rules";
import { loadStations } from "./stations-data";
import { supabase } from "./supabase";

const signal = () => AbortSignal.timeout(20_000);

export type StationBalance = {
  stationId: string; stationName: string; pointsBalance: number;
  pointValue: number | null; currency: string;
  nextTier: { title: string; pointsNeeded: number } | null;
  rewards: RewardView[];
};
export type Redemption = {
  id: string;
  stationName: string;
  title: string;
  pointsSpent: number;
  couponCode: string | null;
  createdAt: string;
};
export type RewardsData = {
  balances: StationBalance[];
  offers: OfferItem[];
  redemptions: Redemption[];
  fetchedAt: string;
};

export type { OfferItem, RewardView };

export async function loadRewards(customerId: string | null): Promise<RewardsData> {
  const sb = supabase();
  const nowIso = new Date().toISOString();

  // 1. First parallel fetch: loyalty_ledger, loadStations, legacy offers
  const [loyaltyRes, stationsResult, offersRes] = await Promise.all([
    customerId
      ? sb.from("loyalty_ledger").select("station_id, points").eq("customer_id", customerId).abortSignal(signal())
      : Promise.resolve({ data: [], error: null }),
    loadStations(),
    sb.from("offers").select("id, station_id, title, code, starts_at, ends_at").eq("is_active", true).lte("starts_at", nowIso).gt("ends_at", nowIso).order("ends_at", { ascending: false }).abortSignal(signal()),
  ]);
  if (loyaltyRes.error) throw new Error(loyaltyRes.error.message);
  if (offersRes.error) throw new Error(offersRes.error.message);

  // Build balance map
  const balanceByStation = new Map<string, number>();
  for (const l of loyaltyRes.data ?? []) balanceByStation.set(l.station_id as string, (balanceByStation.get(l.station_id as string) ?? 0) + (l.points as number));

  // Build coords map from stations
  const stationCoords = new Map<string, { lat: number | null; lng: number | null }>();
  for (const s of stationsResult.stations) stationCoords.set(s.stationId, { lat: s.lat, lng: s.lng });

  // Build promo offers and collect promo stationIds for de-dup
  const promoStationIds = new Set<string>();
  const promoOffers: OfferItem[] = [];
  for (const station of stationsResult.stations) {
    if (station.offer !== null) {
      promoStationIds.add(station.stationId);
      promoOffers.push({
        key: `promo:${station.stationId}`,
        stationId: station.stationId,
        stationName: station.name,
        title: station.offer.title,
        description: station.offer.description,
        endsAt: station.offer.endsAt,
        code: null,
        lat: station.lat,
        lng: station.lng,
      });
    }
  }

  // Legacy offers: skip any stationId that already has a promo offer
  const legacyOfferData = (offersRes.data ?? []).filter((o) => !promoStationIds.has(o.station_id as string));

  const stationIds = [...new Set([
    ...balanceByStation.keys(),
    ...legacyOfferData.map((o) => o.station_id as string),
  ])];

  // 2. Fetch station names for balances + legacy offer stationIds
  const stationInfo = new Map<string, { name: string; currency: string }>();
  if (stationIds.length > 0) {
    const st = await sb.from("public_station_prices").select("station_id, station_name, currency_code").in("station_id", stationIds).abortSignal(signal());
    if (st.error) throw new Error(st.error.message);
    for (const r of st.data ?? []) if (!stationInfo.has(r.station_id as string)) stationInfo.set(r.station_id as string, { name: r.station_name as string, currency: currencyLabel(r.currency_code as string) });
  }

  const pointsStationIds = [...balanceByStation.keys()];

  // 3. Fetch programs, reward_tiers, and redemptions in parallel
  const [programsRes, tiersRes, redemptionsRes] = await Promise.all([
    pointsStationIds.length === 0 ? { data: [], error: null } : sb.from("loyalty_programs").select("station_id, point_value").in("station_id", pointsStationIds).abortSignal(signal()),
    pointsStationIds.length === 0 ? { data: [], error: null } : sb.from("reward_tiers").select("id, title, points_threshold, station_id").in("station_id", pointsStationIds).eq("is_active", true).abortSignal(signal()),
    customerId
      ? sb.from("reward_redemptions").select("id, tier_title, points_spent, coupon_code, created_at, station_id").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(20).abortSignal(signal())
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (programsRes.error) throw new Error(programsRes.error.message);
  if (tiersRes.error) throw new Error(tiersRes.error.message);
  if (redemptionsRes.error) throw new Error(redemptionsRes.error.message);

  const pointValueOf = new Map((programsRes.data ?? []).map((p) => [p.station_id as string, Number(p.point_value)]));

  // Group tiers by station for nextTier (Tier[]) and for rewardViews (parseTiers Reward[])
  const tiersByStation = new Map<string, { title: string; pointsThreshold: number }[]>();
  const rawTiersByStation = new Map<string, unknown[]>();
  for (const t of tiersRes.data ?? []) {
    const sid = t.station_id as string;
    const row = { title: t.title as string, pointsThreshold: t.points_threshold as number };
    const arr = tiersByStation.get(sid);
    if (arr) arr.push(row); else tiersByStation.set(sid, [row]);
    if (!rawTiersByStation.has(sid)) rawTiersByStation.set(sid, []);
    rawTiersByStation.get(sid)!.push(t);
  }
  const parsedTiersByStation = new Map<string, Reward[]>();
  for (const [sid, rows] of rawTiersByStation) parsedTiersByStation.set(sid, parseTiers(rows));

  // 4. Build balances
  const balances: StationBalance[] = [...balanceByStation.entries()]
    .filter(([, points]) => points > 0)
    .map(([stationId, pointsBalance]) => ({
      stationId, stationName: stationInfo.get(stationId)?.name ?? "", pointsBalance,
      pointValue: pointValueOf.get(stationId) ?? null, currency: stationInfo.get(stationId)?.currency ?? "ل.س",
      nextTier: nextTier(tiersByStation.get(stationId) ?? [], pointsBalance),
      rewards: rewardViews(parsedTiersByStation.get(stationId) ?? [], pointsBalance),
    }));

  // 5. Build legacy offer items
  const legacyOffers: OfferItem[] = legacyOfferData.map((o) => {
    const coords = stationCoords.get(o.station_id as string);
    return {
      key: `offer:${o.id}`,
      stationId: o.station_id as string,
      stationName: stationInfo.get(o.station_id as string)?.name ?? "",
      title: o.title as string,
      description: null,
      endsAt: o.ends_at as string | null,
      code: o.code as string | null,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
    };
  });

  const offers = sortOffers([...promoOffers, ...legacyOffers], null, Date.now());

  // 6. Build redemptions; station names from stationInfo map already built
  const redemptions: Redemption[] = (redemptionsRes.data ?? []).map((r) => ({
    id: r.id as string,
    stationName: stationInfo.get(r.station_id as string)?.name ?? "",
    title: r.tier_title as string,
    pointsSpent: r.points_spent as number,
    couponCode: r.coupon_code as string | null,
    createdAt: r.created_at as string,
  }));

  return { balances, offers, redemptions, fetchedAt: new Date().toISOString() };
}
