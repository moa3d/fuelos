import { test } from "node:test";
import assert from "node:assert/strict";
import { formatLiters, formatMoney, formatNumber } from "./format.ts";

test("formatMoney: grouped integer, hides .00, keeps real cents", () => {
  assert.equal(formatMoney("1250000"), "1,250,000 ل.س");
  assert.equal(formatMoney("1250000.00"), "1,250,000 ل.س");
  assert.equal(formatMoney("1250000.50"), "1,250,000.50 ل.س");
  assert.equal(formatMoney("-500.25"), "-500.25 ل.س");
});

test("formatLiters: a numeric string from the database, never parsed through float", () => {
  assert.equal(formatLiters("40.125"), "40.125");
  assert.equal(formatLiters("1234567.000"), "1,234,567");
  assert.equal(formatLiters("0"), "0");
  assert.equal(formatLiters("-12.5"), "-12.5");
  // a value with more digits than a float can represent exactly — still printed verbatim
  assert.equal(formatLiters("99999999999999999.123"), "99,999,999,999,999,999.123");
});

test("formatNumber still works unaffected", () => {
  assert.equal(formatNumber(1234), "1,234");
});
