// Two-step verification data layer (docs/superpowers/specs/2026-12-25-two-step-verification-design.md).
// The actual flow (level check, enroll/verify, "try each phone", last-factor rule) lives in
// @fuelos/core/mfa-flow.ts, shared with the owner app; this file binds it to this app's own client and
// adds the admin-only station reset (admin_station_mfa RPC + reset-member-mfa Edge Function).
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

// ---------- station page: owners/accountants' two-step status + reset ----------

export type StationMfaRow = { userId: string; displayName: string; role: "owner" | "accountant"; mfaEnabled: boolean };

export async function loadStationMfa(stationId: string): Promise<StationMfaRow[]> {
  const { data, error } = await supabase().rpc("admin_station_mfa", { p_station: stationId }).abortSignal(AbortSignal.timeout(20_000));
  if (error) throw new Error(error.message);
  return ((data ?? []) as { user_id: string; display_name: string; role: "owner" | "accountant"; mfa_enabled: boolean }[])
    .map((r) => ({ userId: r.user_id, displayName: r.display_name, role: r.role, mfaEnabled: r.mfa_enabled }));
}

const RESET_MESSAGES: Record<string, string> = {
  FUELOS_PERMISSION_DENIED: "هذا الإجراء متاح لأدمن المنصة فقط",
  FUELOS_BAD_REQUEST: "تحقّق من البيانات المرسلة",
  FUELOS_REASON_REQUIRED: "اكتب سبب إعادة الضبط",
  FUELOS_NOT_FOUND: "لم نجد هذا المستخدم ضمن صاحبي أو محاسبي هذه المحطة",
  FUELOS_INTERNAL: "تعذّر إعادة الضبط الآن — حاول بعد قليل",
};

export type ResetMfaResult = { ok: true; removed: number } | { ok: false; message: string };

export async function resetMemberMfa(stationId: string, userId: string, reason: string): Promise<ResetMfaResult> {
  const { data, error } = await supabase().functions.invoke("reset-member-mfa", {
    body: { station_id: stationId, user_id: userId, reason },
  });
  if (error) {
    const code = await errorCode(error);
    return { ok: false, message: RESET_MESSAGES[code] ?? RESET_MESSAGES.FUELOS_INTERNAL };
  }
  return { ok: true, removed: Number(data?.removed ?? 0) };
}

async function errorCode(error: unknown): Promise<string> {
  try {
    const body = await (error as { context: Response }).context.json();
    return body?.error?.code ?? "FUELOS_INTERNAL";
  } catch {
    return "FUELOS_INTERNAL";
  }
}
