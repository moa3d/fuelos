import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidCoupon, normalizeCoupon } from "./coupon-rules.ts";

test('isValidCoupon("FREE-DELIVERY") → true', () => {
  assert.equal(isValidCoupon("FREE-DELIVERY"), true);
});

test('isValidCoupon("AB") → false (too short)', () => {
  assert.equal(isValidCoupon("AB"), false);
});

test('isValidCoupon("free delivery") → false (lowercase + space)', () => {
  assert.equal(isValidCoupon("free delivery"), false);
});

test('isValidCoupon("ABCDEFGHIJ-1234567890A") → false (21 chars — too long)', () => {
  assert.equal(isValidCoupon("ABCDEFGHIJ-1234567890A"), false);
});

test('normalizeCoupon("  nom-now1 ") → "NOM-NOW1"', () => {
  assert.equal(normalizeCoupon("  nom-now1 "), "NOM-NOW1");
});
