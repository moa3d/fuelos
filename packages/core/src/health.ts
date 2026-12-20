export type CheckResult = { ok: boolean; latencyMs: number };
export type HealthStatus = "ok" | "degraded" | "down";

/** db fails → "down"; auth fails → "degraded"; both ok → "ok" */
export function statusOf(checks: { db: CheckResult; auth: CheckResult }): HealthStatus {
  if (!checks.db.ok) return "down";
  if (!checks.auth.ok) return "degraded";
  return "ok";
}
