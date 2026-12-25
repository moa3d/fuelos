// Two-step verification data layer (docs/superpowers/specs/2026-12-25-two-step-verification-design.md).
// The actual flow (level check, enroll/verify, "try each phone", last-factor rule) lives in
// @fuelos/core/mfa-flow.ts, shared with the admin app; this file only binds it to this app's own client.
import {
  checkAssuranceLevel, listMfaFactors, removeFactor, startEnrollment, verifyEnrollmentCode, verifyStepUp,
  type MfaAssuranceResult, type MfaEnrollResult, type MfaFactorsResult, type MfaVerifyResult,
} from "@fuelos/core";
import { supabase } from "./supabase";

export function mfaAssuranceLevel(): Promise<MfaAssuranceResult> {
  return checkAssuranceLevel(supabase());
}
export function mfaFactors(): Promise<MfaFactorsResult> {
  return listMfaFactors(supabase());
}
export function mfaStartEnrollment(friendlyName: string): Promise<MfaEnrollResult> {
  return startEnrollment(supabase(), friendlyName);
}
export function mfaVerifyEnrollment(factorId: string, code: string): Promise<MfaVerifyResult> {
  return verifyEnrollmentCode(supabase(), factorId, code);
}
export function mfaVerifyStepUp(code: string): Promise<MfaVerifyResult> {
  return verifyStepUp(supabase(), code);
}
export function mfaRemoveFactor(factorId: string): Promise<MfaVerifyResult> {
  return removeFactor(supabase(), factorId);
}

/** Turning off two-step entirely: removes every verified factor, intentionally bypassing the
 * "last factor" rule (removeFactor, @fuelos/core) — the whole point is zero factors left. The caller
 * must already hold an aal2 session and have shown a confirmation (spec: Settings → الأمان). */
export async function mfaTurnOff(): Promise<MfaVerifyResult> {
  const factors = await mfaFactors();
  if (!factors.ok) return { ok: false };
  for (const f of factors.factors) {
    if (f.status !== "verified") continue;
    const { error } = await supabase().auth.mfa.unenroll({ factorId: f.id });
    if (error) return { ok: false, code: error.code };
  }
  return { ok: true };
}
