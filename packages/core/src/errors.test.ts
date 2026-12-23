import { test } from "node:test";
import assert from "node:assert/strict";
import { dataError, errorMessage, loginErrorMessage, isKnownError, FALLBACK_MESSAGE, LOGIN_UNAVAILABLE_MESSAGE } from "./errors.ts";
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

test("dataError keeps the Postgres/PostgREST code on the thrown Error, so retryRead can see it", () => {
  const e = dataError({ message: "permission denied for table stations", code: "42501" });
  assert.ok(e instanceof Error);
  assert.equal(e.message, "permission denied for table stations");
  assert.equal((e as unknown as { code?: string }).code, "42501");
});

test("dataError works when the Supabase error has no code", () => {
  const e = dataError({ message: "network glitch" });
  assert.equal(e.message, "network glitch");
  assert.equal((e as unknown as { code?: string }).code, undefined);
});
