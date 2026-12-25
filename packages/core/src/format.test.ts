import { test } from "node:test";
import assert from "node:assert/strict";
import { fillsText, fillsTextGenitive, formatLiters, formatMoney, formatNumber } from "./format.ts";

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

test("fillsText: Arabic number agreement — واحدة / تان / 3-10 plural / 11+ singular", () => {
  assert.equal(fillsText(1), "تعبئة واحدة");
  assert.equal(fillsText(2), "تعبئتان");
  assert.equal(fillsText(3), "3 تعبئات");
  assert.equal(fillsText(10), "10 تعبئات");
  assert.equal(fillsText(11), "11 تعبئة");
  assert.equal(fillsText(0), "0 تعبئة");
});

test("fillsTextGenitive: the dual takes «تعبئتين» after a preposition (في/من/على); everything else is case-invariant", () => {
  assert.equal(fillsTextGenitive(2), "تعبئتين");
  assert.equal(fillsTextGenitive(1), fillsText(1));
  assert.equal(fillsTextGenitive(3), fillsText(3));
  assert.equal(fillsTextGenitive(11), fillsText(11));
});
