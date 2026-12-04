// C6 «مكافآتي والعروض» helpers.
// Runtime import from sibling distance.ts (no deps of its own) keeps `node --test` working.
import { distanceKm } from "./distance.ts";
import type { Here } from "./distance.ts";

export type OfferStatus = "active" | "expired";
export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

/** design/screens/C6.png: فعّال / منتهٍ. There's no per-customer eligibility signal yet (see docs/briefs/04g),
 * so this is just whether the offer's own window is still open — not personalized "متاح لك". */
export function offerStatus(startsAt: string, endsAt: string, nowMs: number): OfferStatus {
  return Date.parse(endsAt) > nowMs && Date.parse(startsAt) <= nowMs ? "active" : "expired";
}

export function offerBadge(status: OfferStatus): { tone: Tone; label: string } {
  return status === "active" ? { tone: "success", label: "فعّال" } : { tone: "neutral", label: "منتهٍ" };
}

export type Tier = { title: string; pointsThreshold: number };

/** The nearest active tier still above the balance — null once every tier is already reached (or there are
 * none). Points are per station (docs/briefs/06a), so this is evaluated per station too. */
export function nextTier(tiers: Tier[], balance: number): { title: string; pointsNeeded: number } | null {
  const ahead = tiers.filter((t) => t.pointsThreshold > balance).sort((a, b) => a.pointsThreshold - b.pointsThreshold);
  return ahead[0] ? { title: ahead[0].title, pointsNeeded: ahead[0].pointsThreshold - balance } : null;
}

export type Reward = { id: string; title: string; pointsRequired: number };
export type RewardView = Reward & { ready: boolean; pointsLeft: number };
export type OfferItem = {
  key: string;
  stationId: string;
  stationName: string;
  title: string;
  description: string | null;
  endsAt: string | null;
  code: string | null;
  lat: number | null;
  lng: number | null;
};

/** rows is `{id, title, points_threshold}[]` or unknown — drops rows missing id or non-numeric points_threshold */
export function parseTiers(rows: unknown): Reward[] {
  if (!Array.isArray(rows)) return [];
  const out: Reward[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id : null;
    if (id === null) continue;
    const pt = r.points_threshold;
    if (typeof pt !== "number" || !Number.isFinite(pt)) continue;
    out.push({ id, title: typeof r.title === "string" ? r.title : "", pointsRequired: pt });
  }
  return out;
}

/** ascending by pointsRequired; each has ready = balance >= pointsRequired, pointsLeft = max(0, pointsRequired-balance) */
export function rewardViews(tiers: Reward[], balance: number): RewardView[] {
  return [...tiers]
    .sort((a, b) => a.pointsRequired - b.pointsRequired)
    .map((t) => ({
      ...t,
      ready: balance >= t.pointsRequired,
      pointsLeft: Math.max(0, t.pointsRequired - balance),
    }));
}

/** true when 0 < remaining ≤ 24 h (endsAt - nowMs); false when null, already past, or more than 24 h */
export function endingSoon(endsAt: string | null, nowMs: number): boolean {
  if (endsAt === null) return false;
  const ms = Date.parse(endsAt) - nowMs;
  return ms > 0 && ms <= 24 * 60 * 60 * 1000;
}

/** Sort: with here → nearest first (lat null = Infinity), ties by earlier endsAt (null after dated);
    without here → soonest end first (null after dated ones). Never throws on empty list. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function sortOffers(items: OfferItem[], here: Here | null, _nowMs: number): OfferItem[] {
  const out = [...items];
  if (here) {
    out.sort((a, b) => {
      const da = a.lat !== null && a.lng !== null ? distanceKm(here, { lat: a.lat, lng: a.lng }) : Infinity;
      const db = b.lat !== null && b.lng !== null ? distanceKm(here, { lat: b.lat, lng: b.lng }) : Infinity;
      if (da !== db) return da - db;
      const ea = a.endsAt !== null ? Date.parse(a.endsAt) : Infinity;
      const eb = b.endsAt !== null ? Date.parse(b.endsAt) : Infinity;
      return ea - eb;
    });
  } else {
    out.sort((a, b) => {
      const ea = a.endsAt !== null ? Date.parse(a.endsAt) : Infinity;
      const eb = b.endsAt !== null ? Date.parse(b.endsAt) : Infinity;
      return ea - eb;
    });
  }
  return out;
}
