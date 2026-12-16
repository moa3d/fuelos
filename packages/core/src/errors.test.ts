import { test } from "node:test";
import assert from "node:assert/strict";
import { errorMessage, loginErrorMessage, isKnownError, FALLBACK_MESSAGE, LOGIN_UNAVAILABLE_MESSAGE } from "./errors.ts";
import { FEATURE_DISABLED_MESSAGE } from "./sections.ts";

test("feature error codes are mapped", () => {
  assert.equal(errorMessage("FUELOS_FEATURE_DISABLED"), FEATURE_DISABLED_MESSAGE);
  assert.notEqual(errorMessage("FUELOS_FEATURE_DEPENDENCY"), FALLBACK_MESSAGE);
  assert.notEqual(loginErrorMessage("FUELOS_SALES_NOT_ENABLED"), LOGIN_UNAVAILABLE_MESSAGE);
  assert.equal(isKnownError("FUELOS_SALES_NOT_ENABLED"), true);
});

test("FUELOS_INSUFFICIENT_POINTS is mapped and known", () => {
  assert.equal(errorMessage("FUELOS_INSUFFICIENT_POINTS"), "رصيد الزبون لا يكفي لهذه المكافأة");
  assert.equal(isKnownError("FUELOS_INSUFFICIENT_POINTS"), true);
});
