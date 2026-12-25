// The actual two-step verification (TOTP) Supabase calls — shared by both the admin and owner apps so
// the "try each linked phone" and "clean up an abandoned enrollment" flows exist exactly once.
// docs/superpowers/specs/2026-12-25-two-step-verification-design.md
//
// Takes a client instance (the caller's own supabase()) rather than importing @supabase/supabase-js
// itself — this file only depends on the shape of auth.mfa.* it actually calls, so a plain mock
// satisfies it in tests without constructing a real SupabaseClient.
//
// Never logs, stores or forwards a code, secret, qr_code or uri anywhere — every function here either
// returns the raw enrollment payload straight to its caller (which must show it, never log it) or
// returns a structural ok/code result that never carries the attempted code's value.
import {
  canRemoveFactor, classifyMfaAttemptError, shouldTryNextFactor, unverifiedFactorIds,
  type AssuranceLevel, type MfaFactorSummary,
} from "./mfa.ts";

type MfaError = { message: string; code?: string } | null;
type RawFactor = { id: string; friendly_name?: string | null; factor_type: string; status: "verified" | "unverified" };

export type MfaAuthClient = {
  auth: {
    mfa: {
      getAuthenticatorAssuranceLevel(): Promise<{
        data: { currentLevel: string | null; nextLevel: string | null; currentAuthenticationMethods: unknown } | null;
        error: MfaError;
      }>;
      listFactors(): Promise<{ data: { all: RawFactor[] } | null; error: MfaError }>;
      enroll(params: { factorType: "totp"; friendlyName?: string; issuer?: string }): Promise<{
        data: { id: string; type: "totp"; totp: { qr_code: string; secret: string; uri: string } } | null;
        error: MfaError;
      }>;
      unenroll(params: { factorId: string }): Promise<{ data: { id: string } | null; error: MfaError }>;
      challengeAndVerify(params: { factorId: string; code: string }): Promise<{ data: unknown | null; error: MfaError }>;
    };
  };
};

export type MfaAssuranceResult = { ok: true; currentLevel: AssuranceLevel; nextLevel: AssuranceLevel } | { ok: false };
export type MfaFactorsResult = { ok: true; factors: MfaFactorSummary[] } | { ok: false };
export type MfaEnrollResult = { ok: true; factorId: string; qrCode: string; secret: string; uri: string } | { ok: false; code?: string };
export type MfaVerifyResult = { ok: true } | { ok: false; code?: string };

function toLevel(v: string | null | undefined): AssuranceLevel {
  return v === "aal1" || v === "aal2" ? v : null;
}

function toFactor(f: RawFactor): MfaFactorSummary {
  return { id: f.id, friendlyName: f.friendly_name ?? null, status: f.status };
}

/** The level check (spec step 1): currentLevel/nextLevel from the active session. A failure here must
 * never be read as "no step-up needed" — callers get ok:false and must treat that as "can't tell yet",
 * never as access granted. */
export async function checkAssuranceLevel(client: MfaAuthClient): Promise<MfaAssuranceResult> {
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return { ok: false };
  return { ok: true, currentLevel: toLevel(data.currentLevel), nextLevel: toLevel(data.nextLevel) };
}

export async function listMfaFactors(client: MfaAuthClient): Promise<MfaFactorsResult> {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error || !data) return { ok: false };
  return { ok: true, factors: data.all.filter((f) => f.factor_type === "totp").map(toFactor) };
}

/** Enrolling again after an abandoned attempt: remove every unverified TOTP factor first (the server
 * refuses a fresh enroll otherwise), then enroll. Best-effort cleanup — a cleanup failure doesn't block
 * the new attempt, the enroll call itself will surface any real problem. */
export async function startEnrollment(client: MfaAuthClient, friendlyName: string): Promise<MfaEnrollResult> {
  const existing = await listMfaFactors(client);
  if (existing.ok) {
    for (const id of unverifiedFactorIds(existing.factors)) {
      await client.auth.mfa.unenroll({ factorId: id }).catch(() => undefined);
    }
  }
  const { data, error } = await client.auth.mfa.enroll({ factorType: "totp", friendlyName, issuer: "FuelOS" });
  if (error || !data) return { ok: false, code: error?.code };
  return { ok: true, factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri };
}

export async function verifyEnrollmentCode(client: MfaAuthClient, factorId: string, code: string): Promise<MfaVerifyResult> {
  const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
  return error ? { ok: false, code: error.code } : { ok: true };
}

/**
 * Step-up verification (spec: "With several linked phones, try the code against each verified factor
 * through challengeAndVerify"). Tries each verified factor in order; a wrong/expired code moves on to
 * the next one, but any other failure (network, rate limit) stops immediately and is returned as-is —
 * never silently retried, never treated as success.
 */
export async function verifyStepUp(client: MfaAuthClient, code: string): Promise<MfaVerifyResult> {
  const factorsResult = await listMfaFactors(client);
  if (!factorsResult.ok) return { ok: false };
  const verified = factorsResult.factors.filter((f) => f.status === "verified");
  if (verified.length === 0) return { ok: false };

  let lastCode: string | undefined;
  for (let i = 0; i < verified.length; i++) {
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId: verified[i].id, code });
    if (!error) return { ok: true };
    lastCode = error.code;
    const outcome = classifyMfaAttemptError(error.code);
    const isLast = i === verified.length - 1;
    if (!shouldTryNextFactor(outcome, isLast)) return { ok: false, code: lastCode };
  }
  return { ok: false, code: lastCode };
}

/** Enforces the "last factor cannot be removed" rule itself (canRemoveFactor, @fuelos/core/mfa.ts)
 * BEFORE ever calling the server — defense in depth, so a UI bug or a direct call can't bypass the
 * button being disabled. "fuelos_last_factor" is a FuelOS-only sentinel, never a real Supabase code;
 * authErrorMessage (@fuelos/core/auth-errors.ts) maps it to its own message. */
export async function removeFactor(client: MfaAuthClient, factorId: string): Promise<MfaVerifyResult> {
  const factorsResult = await listMfaFactors(client);
  if (factorsResult.ok && !canRemoveFactor(factorsResult.factors, factorId)) {
    return { ok: false, code: "fuelos_last_factor" };
  }
  const { error } = await client.auth.mfa.unenroll({ factorId });
  return error ? { ok: false, code: error.code } : { ok: true };
}
