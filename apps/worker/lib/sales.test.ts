import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutboxRow } from "./db.ts";
import { fillStatusLabel, nonCashCents, refusedFillsNote, salesOfShift, shiftFillsTotals, sumBy, type LocalSale } from "./sales.ts";

function row(overrides: Partial<OutboxRow> & { id: string }): OutboxRow {
  return {
    userId: "u1", rpc: "record_sale", params: { p_shift: "shift-1", p_leg: "leg-1", p_nozzle: "nz-1", p_liters: "10.000", p_method: "cash" },
    createdAt: "2026-12-25T08:00:00Z", attempts: 0, status: "pending", meta: { amount: "1000" },
    ...overrides,
  };
}

/** A LocalSale fixture with the pump/fuel/price fields defaulted — the tests below care about
 * litersMilli/amountCents/method/status only. */
function sale(overrides: Partial<LocalSale> & Pick<LocalSale, "saleId" | "litersMilli" | "amountCents" | "method" | "status">): LocalSale {
  return { legId: "l", nozzleId: "n", createdAt: "", unitPriceCents: 0n, pumpNumber: 0, productName: "", ...overrides };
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
    sale({ saleId: "a", litersMilli: 40_000, amountCents: 500_000n, method: "cash", status: "sent" }),
    sale({ saleId: "b", litersMilli: 20_000, amountCents: 250_000n, method: "cash", status: "pending" }),
    sale({ saleId: "c", litersMilli: 99_000, amountCents: 999_000n, method: "cash", status: "failed_permanent" }),
  ];
  const totals = shiftFillsTotals(sales);
  // only a (sent) + b (pending) count: 40.000 + 20.000 = 60.000 L, 500,000 + 250,000 = 750,000 cents
  assert.equal(totals.fills, 2, "the refused fill is not counted, but still exists in `sales` for the list");
  assert.equal(totals.litersMilli, 60_000);
  assert.equal(totals.amountCents, 750_000n);
});

test("shiftFillsTotals: pending (not yet sent) fills ARE counted — only refused ones are excluded", () => {
  const sales: LocalSale[] = [
    sale({ saleId: "a", litersMilli: 10_000, amountCents: 100_000n, method: "cash", status: "pending" }),
  ];
  assert.deepEqual(shiftFillsTotals(sales), { fills: 1, litersMilli: 10_000, amountCents: 100_000n });
});

test("shiftFillsTotals: no fills at all → zero, not a crash", () => {
  assert.deepEqual(shiftFillsTotals([]), { fills: 0, litersMilli: 0, amountCents: 0n });
});

test("salesOfShift: pump, fuel and unit price come from the outbox row's own meta/params", () => {
  // p_unit_price is a decimal money string (centsToString's output), not a raw cents integer
  const rows = [row({
    id: "s1", status: "sent",
    params: { p_shift: "shift-1", p_leg: "leg-1", p_nozzle: "nz-1", p_liters: "10.000", p_method: "cash", p_unit_price: "125" },
    meta: { amount: "1250", product: "بنزين 95", pump: "3" },
  })];
  const [s] = salesOfShift(rows, "shift-1");
  assert.equal(s.pumpNumber, 3);
  assert.equal(s.productName, "بنزين 95");
  assert.equal(s.unitPriceCents, 12_500n);
});

test("salesOfShift: a row from before these fields existed defaults safely, not a crash", () => {
  const rows = [row({ id: "s1", status: "sent" })]; // row()'s own default meta/params has no pump/product/unit_price
  const [s] = salesOfShift(rows, "shift-1");
  assert.equal(s.pumpNumber, 0);
  assert.equal(s.productName, "");
  assert.equal(s.unitPriceCents, 0n);
});

test("refusedFillsNote: Arabic number + adjective agreement for the refused-fills banner", () => {
  assert.equal(refusedFillsNote(1), "تعبئة واحدة مرفوضة غير محسوبة أعلاه");
  assert.equal(refusedFillsNote(2), "تعبئتان مرفوضتان غير محسوبتين أعلاه");
  assert.equal(refusedFillsNote(3), "3 تعبئات مرفوضة غير محسوبة أعلاه");
  assert.equal(refusedFillsNote(10), "10 تعبئات مرفوضة غير محسوبة أعلاه");
  assert.equal(refusedFillsNote(11), "11 تعبئة مرفوضة غير محسوبة أعلاه");
});

test("fillStatusLabel: the three states the current-shift tab shows", () => {
  assert.equal(fillStatusLabel("sent"), "أُرسلت");
  assert.equal(fillStatusLabel("pending"), "تنتظر الإنترنت");
  assert.equal(fillStatusLabel("failed_permanent"), "مرفوضة");
});

test("money/liters stay exact through totals — no float ever touches the sum", () => {
  // 0.1 + 0.2 is the classic float trap; BigInt cents and integer milliliters never see it
  const sales: LocalSale[] = [
    sale({ saleId: "a", litersMilli: 100, amountCents: 10n, method: "cash", status: "sent" }),
    sale({ saleId: "b", litersMilli: 200, amountCents: 20n, method: "cash", status: "sent" }),
  ];
  const totals = shiftFillsTotals(sales);
  assert.equal(totals.amountCents, 30n);
  assert.equal(typeof totals.amountCents, "bigint");
  assert.equal(totals.litersMilli, 300);
  assert.equal(Number.isInteger(totals.litersMilli), true);
});

test("nonCashCents and sumBy still work (existing behaviour, now exercised by a test)", () => {
  const sales: LocalSale[] = [
    sale({ saleId: "a", litersMilli: 1000, amountCents: 100n, method: "cash", status: "sent" }),
    sale({ saleId: "b", litersMilli: 1000, amountCents: 200n, method: "card", status: "sent" }),
  ];
  assert.equal(nonCashCents(sales), 200n);
  assert.deepEqual(sumBy(sales, "cash"), { cents: 100n, count: 1 });
});
