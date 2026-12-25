// Two-step verification (TOTP) shared logic — docs/superpowers/specs/2026-12-25-two-step-verification-design.md.
// Pure logic only: no Supabase import, no React, no console/Sentry calls — never touches a code, secret
// or token's actual value beyond parsing its shape. Used by both the admin and owner apps.

export type AssuranceLevel = "aal1" | "aal2" | null;

/**
 * The level check that must run before the access check, on every app start and after any sign-in:
 * a verified factor exists but the session hasn't stepped up yet → show the code screen, nothing else
 * loads first. `null` on either side (no session yet, or not determined) never forces a step-up.
 */
export function needsStepUp(currentLevel: AssuranceLevel, nextLevel: AssuranceLevel): boolean {
  return currentLevel === "aal1" && nextLevel === "aal2";
}

export type OfficeRoleForMfa = "owner" | "accountant" | "shift_manager" | "attendant" | (string & {});

/** Only owner/accountant are offered two-step verification — a shift manager's PIN session on the
 * station device has no second step, so the option is never shown. */
export function canUseTwoStepVerification(role: OfficeRoleForMfa): boolean {
  return role === "owner" || role === "accountant";
}

/** Converts Arabic-Indic and Extended Arabic-Indic digits to Latin, strips everything else (pasted
 * spaces, dashes), and caps the result at 6 — the length of a TOTP code. Never logs its input or output. */
export function normalizeCodeInput(input: string): string {
  const latin = input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "");
  return latin.slice(0, 6);
}

/** True once the field holds a complete 6-digit code that hasn't already been submitted — the code
 * screen submits itself at 6 digits, one request at a time; a repeat of the same code (double submit)
 * never re-fires, but a different code (wrong, then right) always does. */
export function shouldSubmitCode(code: string, lastSubmitted: string | null): boolean {
  return /^\d{6}$/.test(code) && code !== lastSubmitted;
}

/** Validates a `?next=` redirect target (the code screen's "where to go once verified"). A prefix check
 * alone is not enough — a browser's URL parser strips tabs/newlines and treats `\` as `/` for a special
 * scheme BEFORE resolving, so `"/\t/evil.example"` looks like an in-app path by its first character yet
 * still resolves off-site. So this resolves `next` exactly as the browser would (against a fixed,
 * meaningless base) and compares the ORIGIN that comes out — only a same-origin result is accepted.
 *
 * The origin check alone is still not enough: resolving ".." segments (plain or percent-encoded, e.g.
 * `"/..//evil.example"`) stays same-origin (the base absorbs the climb) but can leave the normalized
 * PATH itself starting with `//` or `/\` — a value that, handed back to router.replace() on its own,
 * the browser reads as protocol-relative and leaves the site anyway. So the normalized output is
 * checked the same way the input was, before it's ever returned. */
export function safeRedirectPath(next: string | null, fallback: string): string {
  if (!next || !next.startsWith("/")) return fallback;
  const base = "http://fuelos-internal.invalid";
  try {
    const resolved = new URL(next, base);
    if (resolved.origin !== base) return fallback;
    const out = resolved.pathname + resolved.search + resolved.hash;
    if (out.startsWith("//") || out.startsWith("/\\")) return fallback;
    return out;
  } catch {
    return fallback;
  }
}

export type MfaFactorSummary = { id: string; friendlyName: string | null; status: "verified" | "unverified" };

/** Before enrolling again, an unfinished (unverified) factor from an earlier attempt must be removed
 * first, or the server refuses the new enrollment. Returns the ids to unenroll — empty when there's
 * nothing to clean up. */
export function unverifiedFactorIds(factors: MfaFactorSummary[]): string[] {
  return factors.filter((f) => f.status === "unverified").map((f) => f.id);
}

/** Friendly names must be unique among a user's VERIFIED factors (spec: «هاتفي الأساسي», «هاتف
 * احتياطي») — an abandoned, unverified factor's name doesn't block reusing it. */
export function isFriendlyNameTaken(factors: MfaFactorSummary[], name: string): boolean {
  const n = name.trim();
  return factors.some((f) => f.status === "verified" && (f.friendlyName ?? "").trim() === n);
}

/** The last verified factor can never be removed (spec: admin station page, owner security page). An
 * unverified (abandoned) factor can always be removed, even when it's the user's only factor. */
export function canRemoveFactor(factors: MfaFactorSummary[], factorId: string): boolean {
  const target = factors.find((f) => f.id === factorId);
  if (!target) return false;
  if (target.status !== "verified") return true;
  return factors.filter((f) => f.status === "verified").length > 1;
}

export type MfaAttemptOutcome = "wrong_code" | "other_error";

const RETRYABLE_CODES = new Set(["mfa_verification_failed", "mfa_challenge_expired"]);

/** Classifies a failed verify/challengeAndVerify call's error code. Only a wrong or expired code is
 * "wrong_code" — everything else (network failure, rate limit, an unknown/missing code) is
 * "other_error", so a transient failure is never mistaken for "just try the next phone". */
export function classifyMfaAttemptError(code: string | undefined): MfaAttemptOutcome {
  return code && RETRYABLE_CODES.has(code) ? "wrong_code" : "other_error";
}

/**
 * After trying one linked phone and getting `outcome`, should the flow try the NEXT verified factor
 * (true) or stop and surface this result to the user (false)? Only a wrong/expired code is worth
 * retrying against another phone — any other error (network failure, rate limit, etc.) must stop
 * immediately: a transient failure must never be read as "keep trying" and must never let anyone
 * through.
 */
export function shouldTryNextFactor(outcome: MfaAttemptOutcome, isLastFactor: boolean): boolean {
  return outcome === "wrong_code" && !isLastFactor;
}
