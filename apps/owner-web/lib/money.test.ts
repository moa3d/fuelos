import assert from "node:assert/strict";
import { test } from "node:test";
import { litersMilli, litersMilliStr } from "./money.ts";

test("litersMilli: a numeric string with up to 3 decimals becomes thousandths, never a float", () => {
  assert.equal(litersMilli("40.125"), 40_125n);
  assert.equal(litersMilli("40"), 40_000n);
  assert.equal(litersMilli("0.5"), 500n);
});

test("litersMilli: a negative string keeps its sign", () => {
  assert.equal(litersMilli("-12.5"), -12_500n);
});

test("litersMilli: null/undefined → 0n", () => {
  assert.equal(litersMilli(null), 0n);
  assert.equal(litersMilli(undefined), 0n);
});

test("litersMilliStr: round-trips through litersMilli, trailing zeros dropped like centsStr", () => {
  assert.equal(litersMilliStr(40_125n), "40.125");
  assert.equal(litersMilliStr(40_000n), "40");
  assert.equal(litersMilliStr(-12_500n), "-12.500");
  assert.equal(litersMilliStr(0n), "0");
});
