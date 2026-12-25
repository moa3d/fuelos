import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxRow } from "./db.ts";
import { fillStatusLabel, nonCashCents, salesOfShift, shiftFillsTotals, sumBy, type LocalSale } from "./sales.ts";

function row(overrides: Partial<OutboxRow> & { id: string }): OutboxRow {
  return {
    userId: "u1", rpc: "record_sale", params: { p_shift: "shift-1", p_leg: "leg-1", p_nozzle: "nz-1", p_liters: "10.000", p_method: "cash" },
    createdAt: "2026-12-25T08:00:00Z", attempts: 0, status: "pending", meta: { amount: "1000" },
    ...overrides,
  };
}

test("salesOfShift: skips cancelled rows and rows of a different shift", () => {
  const rows = [
    row({ id: "s1", status: "sent" }),
    row({ id: "s2", status: "cancelled" }),
    row({ id: "s3", params: { ...row({ id: "" }).params, p_shift: "shift-2" } }),
  ];
  const sales = salesOfShift(rows, "shift-1");
  assert.deepEqual(sales.map((s) => s.saleId), ["s1"]);
});

test("shiftFillsTotals: refused (failed_permanent) fills are shown in the list but excluded from the totals", () => {
  const sales: LocalSale[] = [
    { saleId: "a", legId: "l", nozzleId: "n", litersMilli: 40_000, amountCents: 500_000n, method: "cash", createdAt: "", status: "sent" },
    { saleId: "b", legId: "l", nozzleId: "n", litersMilli: 20_000, amountCents: 250_000n, method: "cash", createdAt: "", status: "pending" },
    { saleId: "c", legId: "l", nozzleId: "n", litersMilli: 99_000, amountCents: 999_000n, method: "cash", createdAt: "", status: "failed_permanent" },
  ];
  const totals = shiftFillsTotals(sales);
  // only a (sent) + b (pending) count: 40.000 + 20.000 = 60.000 L, 500,000 + 250,000 = 750,000 cents
  assert.equal(totals.fills, 2, "the refused fill is not counted, but still exists in `sales` for the list");
  assert.equal(totals.litersMilli, 60_000);
  assert.equal(totals.amountCents, 750_000n);
});

test("shiftFillsTotals: pending (not yet sent) fills ARE counted — only refused ones are excluded", () => {
  const sales: LocalSale[] = [
    { saleId: "a", legId: "l", nozzleId: "n", litersMilli: 10_000, amountCents: 100_000n, method: "cash", createdAt: "", status: "pending" },
  ];
  assert.deepEqual(shiftFillsTotals(sales), { fills: 1, litersMilli: 10_000, amountCents: 100_000n });
});

test("shiftFillsTotals: no fills at all → zero, not a crash", () => {
  assert.deepEqual(shiftFillsTotals([]), { fills: 0, litersMilli: 0, amountCents: 0n });
});

test("fillStatusLabel: the three states the current-shift tab shows", () => {
  assert.equal(fillStatusLabel("sent"), "أُرسلت");
  assert.equal(fillStatusLabel("pending"), "تنتظر الإنترنت");
  assert.equal(fillStatusLabel("failed_permanent"), "مرفوضة");
});

test("money/liters stay exact through totals — no float ever touches the sum", () => {
  // 0.1 + 0.2 is the classic float trap; BigInt cents and integer milliliters never see it
  const sales: LocalSale[] = [
    { saleId: "a", legId: "l", nozzleId: "n", litersMilli: 100, amountCents: 10n, method: "cash", createdAt: "", status: "sent" },
    { saleId: "b", legId: "l", nozzleId: "n", litersMilli: 200, amountCents: 20n, method: "cash", createdAt: "", status: "sent" },
  ];
  const totals = shiftFillsTotals(sales);
  assert.equal(totals.amountCents, 30n);
  assert.equal(typeof totals.amountCents, "bigint");
  assert.equal(totals.litersMilli, 300);
  assert.equal(Number.isInteger(totals.litersMilli), true);
});

test("nonCashCents and sumBy still work (existing behaviour, now exercised by a test)", () => {
  const sales: LocalSale[] = [
    { saleId: "a", legId: "l", nozzleId: "n", litersMilli: 1000, amountCents: 100n, method: "cash", createdAt: "", status: "sent" },
    { saleId: "b", legId: "l", nozzleId: "n", litersMilli: 1000, amountCents: 200n, method: "card", createdAt: "", status: "sent" },
  ];
  assert.equal(nonCashCents(sales), 200n);
  assert.deepEqual(sumBy(sales, "cash"), { cents: 100n, count: 1 });
});
