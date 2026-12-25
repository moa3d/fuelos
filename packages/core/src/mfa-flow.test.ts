import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkAssuranceLevel, listMfaFactors, removeFactor, startEnrollment, verifyEnrollmentCode, verifyStepUp,
  type MfaAuthClient,
} from "./mfa-flow.ts";

function client(overrides: Partial<MfaAuthClient["auth"]["mfa"]> = {}): MfaAuthClient {
  return {
    auth: {
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal2", currentAuthenticationMethods: [] }, error: null }),
        listFactors: async () => ({ data: { all: [], totp: [], phone: [], webauthn: [] }, error: null }),
        enroll: async () => ({ data: { id: "f1", type: "totp", totp: { qr_code: "<svg/>", secret: "SECRET", uri: "otpauth://x" } }, error: null }),
        unenroll: async () => ({ data: { id: "f1" }, error: null }),
        challengeAndVerify: async () => ({ data: { access_token: "t", token_type: "bearer", expires_in: 3600, refresh_token: "r", user: {} }, error: null }),
        ...overrides,
      },
    },
  } as unknown as MfaAuthClient;
}

// ---- checkAssuranceLevel: the level check ----

test("checkAssuranceLevel: returns currentLevel/nextLevel on success", async () => {
  const res = await checkAssuranceLevel(client());
  assert.deepEqual(res, { ok: true, currentLevel: "aal1", nextLevel: "aal2" });
});

test("checkAssuranceLevel: a network/server error never fakes a level — 'ok: false', never lets anyone through", async () => {
  const res = await checkAssuranceLevel(client({ getAuthenticatorAssuranceLevel: async () => ({ data: null, error: { message: "down", code: "unexpected_failure" } }) }));
  assert.equal(res.ok, false);
});

// ---- listMfaFactors ----

test("listMfaFactors: maps Supabase's factor shape to the pure MfaFactorSummary type", async () => {
  const res = await listMfaFactors(client({
    listFactors: async () => ({
      data: { all: [{ id: "a", friendly_name: "هاتفي", factor_type: "totp", status: "verified" }, { id: "b", friendly_name: null, factor_type: "totp", status: "unverified" }], totp: [], phone: [], webauthn: [] },
      error: null,
    }),
  }));
  assert.deepEqual(res, { ok: true, factors: [
    { id: "a", friendlyName: "هاتفي", status: "verified" },
    { id: "b", friendlyName: null, status: "unverified" },
  ] });
});

test("listMfaFactors: an error → ok:false", async () => {
  const res = await listMfaFactors(client({ listFactors: async () => ({ data: null, error: { message: "down" } }) }));
  assert.equal(res.ok, false);
});

// ---- startEnrollment: abandoned enrollment then a new one ----

test("startEnrollment: removes unverified factors first, then enrolls, returning the QR/secret/uri", async () => {
  const calls: string[] = [];
  const res = await startEnrollment(
    client({
      listFactors: async () => ({ data: { all: [{ id: "old", friendly_name: null, factor_type: "totp", status: "unverified" }], totp: [], phone: [], webauthn: [] }, error: null }),
      unenroll: async (p) => { calls.push(`unenroll:${p.factorId}`); return { data: { id: p.factorId }, error: null }; },
      enroll: async () => { calls.push("enroll"); return { data: { id: "new", type: "totp", totp: { qr_code: "<svg/>", secret: "S", uri: "otpauth://x" } }, error: null }; },
    }),
    "هاتفي الأساسي",
  );
  assert.deepEqual(calls, ["unenroll:old", "enroll"]);
  assert.deepEqual(res, { ok: true, factorId: "new", qrCode: "<svg/>", secret: "S", uri: "otpauth://x" });
});

test("startEnrollment: nothing abandoned → enrolls directly, no unenroll call", async () => {
  const calls: string[] = [];
  await startEnrollment(client({ enroll: async () => { calls.push("enroll"); return { data: { id: "new", type: "totp", totp: { qr_code: "x", secret: "s", uri: "u" } }, error: null }; } }), "هاتفي الأساسي");
  assert.deepEqual(calls, ["enroll"]);
});

test("startEnrollment: the server's enroll failure (e.g. name conflict) surfaces its code, never throws", async () => {
  const res = await startEnrollment(client({ enroll: async () => ({ data: null, error: { message: "taken", code: "mfa_factor_name_conflict" } }) }), "هاتفي الأساسي");
  assert.deepEqual(res, { ok: false, code: "mfa_factor_name_conflict" });
});

// ---- verifyEnrollmentCode / verifyStepUp / removeFactor ----

test("verifyEnrollmentCode: a correct code → ok:true", async () => {
  const res = await verifyEnrollmentCode(client(), "f1", "123456");
  assert.deepEqual(res, { ok: true });
});

test("verifyEnrollmentCode: a wrong code surfaces the code, never throws", async () => {
  const res = await verifyEnrollmentCode(
    client({ challengeAndVerify: async () => ({ data: null, error: { message: "bad", code: "mfa_verification_failed" } }) }),
    "f1", "000000",
  );
  assert.deepEqual(res, { ok: false, code: "mfa_verification_failed" });
});

test("verifyStepUp: one verified factor, correct code → ok:true", async () => {
  const res = await verifyStepUp(
    client({ listFactors: async () => ({ data: { all: [{ id: "f1", friendly_name: null, factor_type: "totp", status: "verified" }], totp: [], phone: [], webauthn: [] }, error: null }) }),
    "123456",
  );
  assert.deepEqual(res, { ok: true });
});

test("verifyStepUp: two verified factors — wrong against the first, right against the second (two factors)", async () => {
  const tried: string[] = [];
  const res = await verifyStepUp(
    client({
      listFactors: async () => ({ data: { all: [
        { id: "f1", friendly_name: null, factor_type: "totp", status: "verified" },
        { id: "f2", friendly_name: null, factor_type: "totp", status: "verified" },
      ], totp: [], phone: [], webauthn: [] }, error: null }),
      challengeAndVerify: async (p) => {
        tried.push(p.factorId);
        return p.factorId === "f1"
          ? { data: null, error: { message: "bad", code: "mfa_verification_failed" } }
          : { data: { access_token: "t", token_type: "bearer", expires_in: 3600, refresh_token: "r", user: {} }, error: null };
      },
    }),
    "123456",
  );
  assert.deepEqual(tried, ["f1", "f2"]);
  assert.deepEqual(res, { ok: true });
});

test("verifyStepUp: wrong against every factor → ok:false with the wrong-code code", async () => {
  const res = await verifyStepUp(
    client({
      listFactors: async () => ({ data: { all: [{ id: "f1", friendly_name: null, factor_type: "totp", status: "verified" }], totp: [], phone: [], webauthn: [] }, error: null }),
      challengeAndVerify: async () => ({ data: null, error: { message: "bad", code: "mfa_verification_failed" } }),
    }),
    "000000",
  );
  assert.deepEqual(res, { ok: false, code: "mfa_verification_failed" });
});

test("verifyStepUp: a network failure on the first factor stops immediately — never tries the next factor, never lets anyone through", async () => {
  const tried: string[] = [];
  const res = await verifyStepUp(
    client({
      listFactors: async () => ({ data: { all: [
        { id: "f1", friendly_name: null, factor_type: "totp", status: "verified" },
        { id: "f2", friendly_name: null, factor_type: "totp", status: "verified" },
      ], totp: [], phone: [], webauthn: [] }, error: null }),
      challengeAndVerify: async (p) => { tried.push(p.factorId); return { data: null, error: { message: "network", code: undefined } }; },
    }),
    "123456",
  );
  assert.deepEqual(tried, ["f1"]);
  assert.equal(res.ok, false);
});

test("verifyStepUp: no verified factors at all → ok:false, never ok:true", async () => {
  const res = await verifyStepUp(client({ listFactors: async () => ({ data: { all: [], totp: [], phone: [], webauthn: [] }, error: null }) }), "123456");
  assert.equal(res.ok, false);
});

test("removeFactor: a second verified factor exists → succeeds", async () => {
  const res = await removeFactor(
    client({ listFactors: async () => ({ data: { all: [
      { id: "f1", friendly_name: null, factor_type: "totp", status: "verified" },
      { id: "f2", friendly_name: null, factor_type: "totp", status: "verified" },
    ], totp: [], phone: [], webauthn: [] }, error: null }) }),
    "f1",
  );
  assert.deepEqual(res, { ok: true });
});

test("removeFactor: the last verified factor is blocked BEFORE calling the server at all", async () => {
  const calls: string[] = [];
  const res = await removeFactor(
    client({
      listFactors: async () => ({ data: { all: [{ id: "f1", friendly_name: null, factor_type: "totp", status: "verified" }], totp: [], phone: [], webauthn: [] }, error: null }),
      unenroll: async (p) => { calls.push(`unenroll:${p.factorId}`); return { data: { id: p.factorId }, error: null }; },
    }),
    "f1",
  );
  assert.deepEqual(res, { ok: false, code: "fuelos_last_factor" });
  assert.deepEqual(calls, [], "the server is never called once the client-side rule already blocks it");
});

test("removeFactor: the server itself refuses for some other reason → that code passes through unchanged", async () => {
  const res = await removeFactor(
    client({
      listFactors: async () => ({ data: { all: [
        { id: "f1", friendly_name: null, factor_type: "totp", status: "verified" },
        { id: "f2", friendly_name: null, factor_type: "totp", status: "verified" },
      ], totp: [], phone: [], webauthn: [] }, error: null }),
      unenroll: async () => ({ data: null, error: { message: "no", code: "mfa_factor_not_found" } }),
    }),
    "f1",
  );
  assert.deepEqual(res, { ok: false, code: "mfa_factor_not_found" });
});
