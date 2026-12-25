import assert from "node:assert/strict";
import { test } from "node:test";
import { absLitersString, parseAttendantFills, parseAttendantTotals, unrecordedClass } from "./attendant-sales-rules.ts";

test("unrecordedClass: zero, with or without trailing decimals", () => {
  assert.equal(unrecordedClass("0"), "zero");
  assert.equal(unrecordedClass("0.00"), "zero");
  assert.equal(unrecordedClass("-0"), "zero");
});

test("unrecordedClass: positive — sold more than recorded (a gap to fix)", () => {
  assert.equal(unrecordedClass("12.500"), "positive");
  assert.equal(unrecordedClass("0.001"), "positive");
});

test("unrecordedClass: negative unrecorded liters — recorded more than the meter shows", () => {
  assert.equal(unrecordedClass("-12.500"), "negative");
  assert.equal(unrecordedClass("-0.001"), "negative");
  // large enough that Number() parsing would still work here, but the classifier must not need it —
  // it only inspects the string's sign and digits, never routes through a float
  assert.equal(unrecordedClass("-99999999999999999.123"), "negative");
});

test("absLitersString: strips the sign only, keeps every digit (no float parsing)", () => {
  assert.equal(absLitersString("-12.500"), "12.500");
  assert.equal(absLitersString("12.500"), "12.500");
  assert.equal(absLitersString("-99999999999999999.123"), "99999999999999999.123");
});

test("parseAttendantTotals: maps the RPC's snake_case rows, defends against missing fields", () => {
  const rows = parseAttendantTotals([
    { attendant_id: "u1", display_name: "خالد العمر", is_active: true, shifts: 5, open_shifts: 1, fills: 40, sold_liters: "1200.500", sold_amount: "15000000", unrecorded_liters: "0" },
    { attendant_id: "u2" }, // a departed attendant row with most fields null/absent
  ]);
  assert.deepEqual(rows[0], {
    attendantId: "u1", displayName: "خالد العمر", isActive: true, shifts: 5, openShifts: 1,
    fills: 40, soldLiters: "1200.500", soldAmount: "15000000", unrecordedLiters: "0",
  });
  assert.deepEqual(rows[1], {
    attendantId: "u2", displayName: "", isActive: false, shifts: 0, openShifts: 0,
    fills: 0, soldLiters: "0", soldAmount: "0", unrecordedLiters: "0",
  });
});

test("parseAttendantFills: a voided fill is kept (shown in the panel, excluded only from the card's totals)", () => {
  const rows = parseAttendantFills([
    { sale_id: "s1", filled_at: "2026-12-25T08:00:00Z", received_at: "2026-12-25T08:00:05Z", pump_number: 3, product_name: "بنزين 95", liters: "40.000", unit_price: "12500", amount: "500000", payment_method: "cash", status: "recorded", invoice_number: null, company_name: null, customer_name: null },
    { sale_id: "s2", filled_at: "2026-12-25T07:00:00Z", received_at: "2026-12-25T07:00:05Z", pump_number: 3, product_name: "بنزين 95", liters: "20.000", unit_price: "12500", amount: "250000", payment_method: "credit", status: "voided", invoice_number: 102, company_name: "شركة الأمل", customer_name: null },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].status, "voided");
  assert.equal(rows[1].companyName, "شركة الأمل");
  assert.equal(rows[1].invoiceNumber, 102);
});
