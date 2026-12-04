// Pure logic for reward redemption — no runtime imports other than import type from sibling files.
// Parser, text generators and state helpers. No network or DB calls.

import type { CustomerMatch } from "./customer-lookup.ts";

export type RedeemableReward = { tierId: string; title: string; pointsRequired: number; hasCode: boolean };
export type RedeemResult = { redemptionId: string; title: string; pointsSpent: number; balance: number; hasCode: boolean };
export type PendingRequest = { tierId: string; id: string };

/** Parses the raw `rewards` array from lookup_customer_for_sale, mapping snake_case to camelCase.
 *  Any item missing required fields is silently dropped. Returns [] for non-array input. */
export function parseRewards(json: unknown): RedeemableReward[] {
  if (!Array.isArray(json)) return [];
  const result: RedeemableReward[] = [];
  for (const item of json) {
    if (
      item != null &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).tier_id === "string" &&
      typeof (item as Record<string, unknown>).title === "string" &&
      typeof (item as Record<string, unknown>).points_required === "number" &&
      typeof (item as Record<string, unknown>).has_code === "boolean"
    ) {
      const r = item as Record<string, unknown>;
      result.push({
        tierId: r.tier_id as string,
        title: r.title as string,
        pointsRequired: r.points_required as number,
        hasCode: r.has_code as boolean,
      });
    }
  }
  return result;
}

/** Parses the jsonb result from the redeem_reward RPC. Returns null if the shape is unexpected. */
export function parseRedeemResult(json: unknown): RedeemResult | null {
  if (json == null || typeof json !== "object") return null;
  const r = json as Record<string, unknown>;
  if (
    typeof r.redemption_id !== "string" ||
    typeof r.title !== "string" ||
    typeof r.points_spent !== "number" ||
    typeof r.balance !== "number" ||
    typeof r.has_code !== "boolean"
  ) return null;
  return {
    redemptionId: r.redemption_id,
    title: r.title,
    pointsSpent: r.points_spent,
    balance: r.balance,
    hasCode: r.has_code,
  };
}

/** Confirmation question shown before the attendant taps «تأكيد». */
export function confirmText(r: { title: string; pointsRequired: number }, customerName: string): string {
  return `صرف «${r.title}» (${r.pointsRequired} نقطة) لـ ${customerName}؟`;
}

/** Success message shown after a successful redemption. */
export function successText(r: RedeemResult): string {
  const base = `تم الصرف — الرصيد المتبقي ${r.balance} نقطة`;
  return r.hasCode ? `${base} — الكود ظاهر الآن في تطبيق الزبون` : base;
}

/** Returns a new CustomerMatch with updated points and re-filtered affordable rewards. */
export function applyRedeem(match: CustomerMatch, r: RedeemResult): CustomerMatch {
  return {
    ...match,
    points: r.balance,
    rewards: match.rewards.filter((rw) => rw.pointsRequired <= r.balance),
  };
}

/** Returns the same PendingRequest when tierId matches (idempotent retry), or a new one. */
export function requestFor(prev: PendingRequest | null, tierId: string, newId: () => string): PendingRequest {
  if (prev && prev.tierId === tierId) return prev;
  return { tierId, id: newId() };
}
