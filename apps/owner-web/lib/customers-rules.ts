// Pure helpers for the customers / companies data layer. No browser or Supabase imports.
// BigInt cents throughout — no floats for money.
import { cents } from "./money.ts";
import { utilizationPercent } from "./company-rules.ts";
import { aggregateAging, type AgingBucket } from "./report-rules.ts";

/** One unpaid lot row returned by company_unpaid_lots(p_station). Lots are sorted oldest-first by the DB. */
export type LotRow = { company_account_id: string; at: string; unpaid: string };

/** Age of the oldest lot in whole days; null when the list is empty. */
function oldestAgeDays(lots: { at: string }[], nowMs: number): number | null {
  if (lots.length === 0) return null;
  const oldest = Math.min(...lots.map((l) => Date.parse(l.at)));
  return Math.floor((nowMs - oldest) / 86_400_000);
}

/**
 * Map raw lot rows from company_unpaid_lots() into per-company balance/utilization figures.
 *
 * @param lots      All lot rows for the station (from the RPC, oldest-first per company).
 * @param companyIds The ordered list of company IDs (from company_accounts).
 * @param limitCents Credit limit per company (BigInt cents).
 * @param nowMs      Current timestamp in milliseconds.
 * @returns Map keyed by company_account_id with balanceCents, remainingCents, overdueDays, utilPct.
 */
export function lotsToCompanyFigures(
  lots: LotRow[],
  companyIds: string[],
  limitCents: Map<string, bigint>,
  nowMs: number,
): Map<string, { balanceCents: bigint; remainingCents: bigint; overdueDays: number | null; utilPct: number }> {
  // Group lots by company (preserves DB order: oldest-first)
  const byCompany = new Map<string, LotRow[]>();
  for (const lot of lots) {
    const arr = byCompany.get(lot.company_account_id);
    if (arr) arr.push(lot);
    else byCompany.set(lot.company_account_id, [lot]);
  }

  const result = new Map<string, { balanceCents: bigint; remainingCents: bigint; overdueDays: number | null; utilPct: number }>();
  for (const id of companyIds) {
    const companyLots = byCompany.get(id) ?? [];
    const balanceCents = companyLots.reduce((sum, l) => sum + cents(l.unpaid), 0n);
    const limit = limitCents.get(id) ?? 0n;
    const remainingCents = balanceCents < limit ? limit - balanceCents : 0n;
    result.set(id, {
      balanceCents,
      remainingCents,
      overdueDays: oldestAgeDays(companyLots, nowMs),
      utilPct: utilizationPercent(remainingCents, limit),
    });
  }
  return result;
}

/**
 * Station-wide debt aging (O6 «أعمار الديون»): the same lot rows as lotsToCompanyFigures, summed by each
 * lot's own age into the three buckets — not per company. A company with no lots contributes nothing.
 */
export function lotsToAgingBuckets(lots: LotRow[], nowMs: number): Record<AgingBucket, bigint> {
  return aggregateAging(lots.map((l) => ({
    amountCents: cents(l.unpaid),
    ageDays: Math.floor((nowMs - Date.parse(l.at)) / 86_400_000),
  })));
}
