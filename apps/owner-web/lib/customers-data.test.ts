import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketOf } from "./company-rules.ts";
import { lotsToCompanyFigures, type LotRow } from "./customers-rules.ts";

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
