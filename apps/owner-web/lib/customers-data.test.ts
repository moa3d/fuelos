import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketOf } from "./company-rules.ts";
import { lotsToAgingBuckets, lotsToCompanyFigures, type LotRow } from "./customers-rules.ts";

const now = Date.parse("2026-12-18T12:00:00Z");
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

test("two companies: balanceCents is sum of their own lots", () => {
  const lots: LotRow[] = [
    { company_account_id: "co-a", at: daysAgo(10), unpaid: "1000.00" },
    { company_account_id: "co-a", at: daysAgo(5), unpaid: "500.00" },
    { company_account_id: "co-b", at: daysAgo(20), unpaid: "2000.00" },
  ];
  const limits = new Map([["co-a", 500_000_00n], ["co-b", 500_000_00n]]);
  const result = lotsToCompanyFigures(lots, ["co-a", "co-b"], limits, now);

  // 1000.00 + 500.00 = 1500.00 → 150_000 cents
  assert.equal(result.get("co-a")!.balanceCents, 150_000n);
  // 2000.00 → 200_000 cents
  assert.equal(result.get("co-b")!.balanceCents, 200_000n);
  // oldest unpaid lot age comes from the oldest lot per company
  assert.equal(result.get("co-a")!.overdueDays, 10);
  assert.equal(result.get("co-b")!.overdueDays, 20);
});

test("empty lots: balance 0, overdueDays null, utilPct 0", () => {
  const limits = new Map([["co-a", 500_000_00n]]);
  const result = lotsToCompanyFigures([], ["co-a"], limits, now);

  const fig = result.get("co-a")!;
  assert.equal(fig.balanceCents, 0n);
  assert.equal(fig.overdueDays, null);
  assert.equal(fig.utilPct, 0);
  assert.equal(fig.remainingCents, 500_000_00n);
});

test("aging bucket boundaries: overdueDays at 30, 31, 60, 61 days", () => {
  for (const days of [30, 31, 60, 61]) {
    const lots: LotRow[] = [{ company_account_id: "co-x", at: daysAgo(days), unpaid: "100.00" }];
    const limits = new Map([["co-x", 500_000_00n]]);
    const result = lotsToCompanyFigures(lots, ["co-x"], limits, now);
    assert.equal(result.get("co-x")!.overdueDays, days, `expected overdueDays=${days}`);
  }

  // confirm bucket classification at boundaries (matches what loadReports uses)
  assert.equal(bucketOf(30), "0-30");
  assert.equal(bucketOf(31), "31-60");
  assert.equal(bucketOf(60), "31-60");
  assert.equal(bucketOf(61), "60+");
});

test("full path: company_unpaid_lots rows → per-company balance/overdueDays and station-wide aging buckets", () => {
  const lots: LotRow[] = [
    { company_account_id: "co-a", at: daysAgo(10), unpaid: "1000.00" }, // 0-30
    { company_account_id: "co-a", at: daysAgo(30), unpaid: "500.00" },  // boundary: 30 → 0-30
    { company_account_id: "co-b", at: daysAgo(31), unpaid: "2000.00" }, // boundary: 31 → 31-60
    { company_account_id: "co-b", at: daysAgo(60), unpaid: "300.00" },  // boundary: 60 → 31-60
    { company_account_id: "co-c", at: daysAgo(61), unpaid: "900.00" },  // boundary: 61 → 60+
  ];
  const companyIds = ["co-a", "co-b", "co-c", "co-empty"]; // co-empty has no lots at all
  const limits = new Map(companyIds.map((id) => [id, 500_000_00n]));

  // per-company balance/overdueDays still correct alongside the station-wide buckets
  const figures = lotsToCompanyFigures(lots, companyIds, limits, now);
  assert.equal(figures.get("co-a")!.balanceCents, 150_000n);
  assert.equal(figures.get("co-b")!.balanceCents, 230_000n);
  assert.equal(figures.get("co-c")!.balanceCents, 90_000n);
  assert.equal(figures.get("co-empty")!.balanceCents, 0n);
  // overdueDays is the age of each company's oldest lot
  assert.equal(figures.get("co-a")!.overdueDays, 30);
  assert.equal(figures.get("co-b")!.overdueDays, 60);
  assert.equal(figures.get("co-c")!.overdueDays, 61);
  assert.equal(figures.get("co-empty")!.overdueDays, null);

  // station-wide buckets: same lots, summed by each lot's own age — co-empty contributes nothing
  const buckets = lotsToAgingBuckets(lots, now);
  assert.deepEqual(buckets, { "0-30": 150_000n, "31-60": 230_000n, "60+": 90_000n });
});

test("lotsToAgingBuckets: no lots at all → every bucket is zero", () => {
  assert.deepEqual(lotsToAgingBuckets([], now), { "0-30": 0n, "31-60": 0n, "60+": 0n });
});
