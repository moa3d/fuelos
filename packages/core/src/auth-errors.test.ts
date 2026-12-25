import assert from "node:assert/strict";
import { test } from "node:test";
import { authErrorMessage, MFA_WRONG_CODE_MESSAGE } from "./auth-errors.ts";

test("authErrorMessage: a wrong or expired MFA code gets the spec's exact wording", () => {
  assert.equal(authErrorMessage({ code: "mfa_verification_failed" }), MFA_WRONG_CODE_MESSAGE);
  assert.equal(authErrorMessage({ code: "mfa_challenge_expired" }), MFA_WRONG_CODE_MESSAGE);
});

test("authErrorMessage: a taken friendly name and too many unverified factors get distinct messages", () => {
  const nameConflict = authErrorMessage({ code: "mfa_factor_name_conflict" });
  const tooMany = authErrorMessage({ code: "too_many_enrolled_mfa_factors" });
  assert.notEqual(nameConflict, tooMany);
  assert.notEqual(nameConflict, MFA_WRONG_CODE_MESSAGE);
});

test("authErrorMessage: insufficient_aal (an action needing aal2 attempted at aal1) is a known, non-fallback message", () => {
  const msg = authErrorMessage({ code: "insufficient_aal" });
  assert.notEqual(msg, "تعذّر الدخول الآن — حاول بعد قليل");
});

test("authErrorMessage: fuelos_last_factor (FuelOS's own sentinel, not a real Supabase code) is a known, distinct message", () => {
  const msg = authErrorMessage({ code: "fuelos_last_factor" });
  assert.notEqual(msg, "تعذّر الدخول الآن — حاول بعد قليل");
  assert.notEqual(msg, authErrorMessage({ code: "mfa_factor_not_found" }));
});

test("authErrorMessage: network failure still wins over an MFA code (same precedence as every other code)", () => {
  assert.equal(authErrorMessage({ code: "mfa_verification_failed", status: 0 }), "لا يوجد اتصال بالإنترنت — تحقق من الشبكة ثم حاول مرة أخرى");
});
