import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canRemoveFactor, canUseTwoStepVerification, classifyMfaAttemptError, isFriendlyNameTaken, needsStepUp,
  normalizeCodeInput, safeRedirectPath, shouldSubmitCode, shouldTryNextFactor, unverifiedFactorIds,
  type MfaFactorSummary,
} from "./mfa.ts";

// ---- needsStepUp: the level check that must run before the access check ----

test("needsStepUp: aal1 current + aal2 next → true (a verified factor exists but the session hasn't stepped up)", () => {
  assert.equal(needsStepUp("aal1", "aal2"), true);
});

test("needsStepUp: aal1 current + aal1 next (no verified factor) → false, continue to the access check", () => {
  assert.equal(needsStepUp("aal1", "aal1"), false);
});

test("needsStepUp: aal2 current (already stepped up) → false regardless of nextLevel", () => {
  assert.equal(needsStepUp("aal2", "aal2"), false);
});

test("needsStepUp: null levels (no session / not yet known) → false, never a false step-up demand", () => {
  assert.equal(needsStepUp(null, "aal2"), false);
  assert.equal(needsStepUp("aal1", null), false);
});

// ---- canUseTwoStepVerification: only owner/accountant are offered it ----

test("canUseTwoStepVerification: owner and accountant → true", () => {
  assert.equal(canUseTwoStepVerification("owner"), true);
  assert.equal(canUseTwoStepVerification("accountant"), true);
});

test("canUseTwoStepVerification: shift manager and attendant → false (the PIN session has no second step)", () => {
  assert.equal(canUseTwoStepVerification("shift_manager"), false);
  assert.equal(canUseTwoStepVerification("attendant"), false);
});

// ---- normalizeCodeInput: Arabic digits, pasted spaces, capped at 6 ----

test("normalizeCodeInput: plain digits pass through, capped at 6", () => {
  assert.equal(normalizeCodeInput("123456"), "123456");
  assert.equal(normalizeCodeInput("1234567890"), "123456");
});

test("normalizeCodeInput: Arabic-Indic digits convert to Latin", () => {
  assert.equal(normalizeCodeInput("١٢٣٤٥٦"), "123456");
});

test("normalizeCodeInput: Extended Arabic-Indic (Farsi/Urdu) digits convert to Latin", () => {
  assert.equal(normalizeCodeInput("۱۲۳۴۵۶"), "123456");
});

test("normalizeCodeInput: pasted spaces and separators are stripped", () => {
  assert.equal(normalizeCodeInput("123 456"), "123456");
  assert.equal(normalizeCodeInput("12-34-56"), "123456");
});

test("normalizeCodeInput: non-digit characters are dropped entirely", () => {
  assert.equal(normalizeCodeInput("12a34b56"), "123456");
});

// ---- shouldSubmitCode: submits by itself at 6 digits, one request at a time (double submit) ----

test("shouldSubmitCode: a complete 6-digit code not yet submitted → true", () => {
  assert.equal(shouldSubmitCode("123456", null), true);
});

test("shouldSubmitCode: fewer than 6 digits → false, never submits early", () => {
  assert.equal(shouldSubmitCode("12345", null), false);
});

test("shouldSubmitCode: the exact same code already submitted → false (double submit guard)", () => {
  assert.equal(shouldSubmitCode("123456", "123456"), false);
});

test("shouldSubmitCode: a different code after a wrong attempt → true (wrong code, then right code)", () => {
  assert.equal(shouldSubmitCode("654321", "123456"), true);
});

// ---- unverifiedFactorIds: abandoned enrollment then a new one ----

function factor(overrides: Partial<MfaFactorSummary> & { id: string }): MfaFactorSummary {
  return { friendlyName: null, status: "verified", ...overrides };
}

test("unverifiedFactorIds: returns only the unverified (abandoned) factors", () => {
  const factors = [factor({ id: "a", status: "verified" }), factor({ id: "b", status: "unverified" }), factor({ id: "c", status: "unverified" })];
  assert.deepEqual(unverifiedFactorIds(factors), ["b", "c"]);
});

test("unverifiedFactorIds: nothing abandoned → empty array", () => {
  assert.deepEqual(unverifiedFactorIds([factor({ id: "a", status: "verified" })]), []);
});

// ---- isFriendlyNameTaken: friendly names must be unique («هاتفي الأساسي», «هاتف احتياطي») ----

test("isFriendlyNameTaken: a verified factor already uses this name → true", () => {
  const factors = [factor({ id: "a", friendlyName: "هاتفي الأساسي", status: "verified" })];
  assert.equal(isFriendlyNameTaken(factors, "هاتفي الأساسي"), true);
});

test("isFriendlyNameTaken: an unverified (abandoned) factor's name doesn't block reuse", () => {
  const factors = [factor({ id: "a", friendlyName: "هاتفي الأساسي", status: "unverified" })];
  assert.equal(isFriendlyNameTaken(factors, "هاتفي الأساسي"), false);
});

test("isFriendlyNameTaken: a different name → false", () => {
  const factors = [factor({ id: "a", friendlyName: "هاتفي الأساسي", status: "verified" })];
  assert.equal(isFriendlyNameTaken(factors, "هاتف احتياطي"), false);
});

// ---- canRemoveFactor: the last admin factor cannot be removed ----

test("canRemoveFactor: two verified factors → either can be removed", () => {
  const factors = [factor({ id: "a", status: "verified" }), factor({ id: "b", status: "verified" })];
  assert.equal(canRemoveFactor(factors, "a"), true);
  assert.equal(canRemoveFactor(factors, "b"), true);
});

test("canRemoveFactor: the only verified factor cannot be removed", () => {
  const factors = [factor({ id: "a", status: "verified" })];
  assert.equal(canRemoveFactor(factors, "a"), false);
});

test("canRemoveFactor: an unverified (abandoned) factor can always be removed, even alone", () => {
  const factors = [factor({ id: "a", status: "unverified" })];
  assert.equal(canRemoveFactor(factors, "a"), true);
});

test("canRemoveFactor: removing an unverified factor is fine even when it's the only one AND a verified one also exists", () => {
  const factors = [factor({ id: "a", status: "verified" }), factor({ id: "b", status: "unverified" })];
  assert.equal(canRemoveFactor(factors, "b"), true);
  assert.equal(canRemoveFactor(factors, "a"), false);
});

test("canRemoveFactor: an unknown factor id → false", () => {
  assert.equal(canRemoveFactor([factor({ id: "a", status: "verified" })], "nope"), false);
});

// ---- classifyMfaAttemptError / shouldTryNextFactor: two factors, and network failure never lets anyone through ----

test("classifyMfaAttemptError: a wrong or expired code is retryable against another factor", () => {
  assert.equal(classifyMfaAttemptError("mfa_verification_failed"), "wrong_code");
  assert.equal(classifyMfaAttemptError("mfa_challenge_expired"), "wrong_code");
});

test("classifyMfaAttemptError: anything else (network, rate limit, unknown, no code at all) is NOT retryable", () => {
  assert.equal(classifyMfaAttemptError("over_request_rate_limit"), "other_error");
  assert.equal(classifyMfaAttemptError(undefined), "other_error");
  assert.equal(classifyMfaAttemptError("insufficient_aal"), "other_error");
});

test("shouldTryNextFactor: wrong code and another factor remains → true (try the next linked phone)", () => {
  assert.equal(shouldTryNextFactor("wrong_code", false), true);
});

test("shouldTryNextFactor: wrong code but this was the last factor → false, surface the failure", () => {
  assert.equal(shouldTryNextFactor("wrong_code", true), false);
});

test("shouldTryNextFactor: any other error (network failure, rate limit) never continues to the next factor — never lets anyone through", () => {
  assert.equal(shouldTryNextFactor("other_error", false), false);
  assert.equal(shouldTryNextFactor("other_error", true), false);
});

// ---- safeRedirectPath: the code screen's ?next= must never leave the app (open redirect) ----

test("safeRedirectPath: a plain in-app path is kept as-is", () => {
  assert.equal(safeRedirectPath("/dashboard", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/settings", "/dashboard"), "/settings");
});

test("safeRedirectPath: an absolute URL to another host is rejected, even same-looking schemes", () => {
  assert.equal(safeRedirectPath("https://evil.example/login", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("http://evil.example", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: a protocol-relative URL (//host/path) is rejected — browsers treat // as an absolute URL", () => {
  assert.equal(safeRedirectPath("//evil.example/login", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: a backslash variant some browsers still treat as protocol-relative is rejected", () => {
  assert.equal(safeRedirectPath("/\\evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("\\/evil.example", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: a leading tab or newline before the backslash/slash trick is rejected too — the URL parser strips these before resolving, so a prefix check alone is not enough", () => {
  assert.equal(safeRedirectPath("/\t/evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/\n\\evil.example", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: dot-segment climbing stays same-origin but must not be allowed to leave the normalized path starting with // or /\\ — that value alone, handed back to router.replace(), is still read as protocol-relative", () => {
  assert.equal(safeRedirectPath("/..//evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/a/..//evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/a/../\\evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/%2e%2e//evil.example", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/..//evil.example?a#b", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("/.//evil.example", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: query strings and hashes on an ordinary in-app path are kept", () => {
  assert.equal(safeRedirectPath("/settings?tab=mfa#x", "/dashboard"), "/settings?tab=mfa#x");
});

test("safeRedirectPath: a javascript: or data: URL is rejected", () => {
  assert.equal(safeRedirectPath("javascript:alert(1)", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("data:text/html,<script>alert(1)</script>", "/dashboard"), "/dashboard");
});

test("safeRedirectPath: null, empty, or a path not starting with '/' falls back", () => {
  assert.equal(safeRedirectPath(null, "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("", "/dashboard"), "/dashboard");
  assert.equal(safeRedirectPath("dashboard", "/dashboard"), "/dashboard");
});
