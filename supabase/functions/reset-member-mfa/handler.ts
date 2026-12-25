// FuelOS — a platform admin removes the two-step verification of an owner or accountant who lost the phone.
// Pure request handling; the Supabase calls are injected (index.ts), so this file runs under `node --test` too.
// Design: docs/superpowers/specs/2026-12-25-two-step-verification-design.md
//
// POST (Authorization: Bearer <platform admin's session>) { station_id, user_id, reason } → 200 { removed }
// Errors → { error: { code, detail? } }: FUELOS_PERMISSION_DENIED (403), FUELOS_BAD_REQUEST (400),
// FUELOS_REASON_REQUIRED (400), FUELOS_NOT_FOUND (404), FUELOS_INTERNAL (500).

export type Deps = {
  /** Optional: report an unexpected failure (the FUELOS_INTERNAL path) to monitoring. Never throws. */
  onUnexpectedError?(e: unknown): Promise<unknown>;
  /** The caller's user id if the session belongs to a platform admin (and passed two-step verification). */
  callerIsPlatformAdmin(jwt: string): Promise<{ userId: string } | { error: "forbidden" }>;
  /** An owner or accountant of that station who is NOT platform staff. */
  isResettable(stationId: string, userId: string): Promise<boolean>;
  /** Throws if the row cannot be written: no reset without a trace. */
  audit(row: { actor_id: string; station_id: string; user_id: string; reason: string }): Promise<void>;
  /** Removes every factor and returns how many. Supabase signs the user out everywhere. */
  removeFactors(userId: string): Promise<number>;
};

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function fail(status: number, code: string, detail?: string): Response {
  return json({ error: { code, ...(detail ? { detail } : {}) } }, status);
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return fail(405, "FUELOS_BAD_REQUEST", "method");
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return fail(403, "FUELOS_PERMISSION_DENIED");

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return fail(400, "FUELOS_BAD_REQUEST", "invalid JSON");
  }

  try {
    const caller = await deps.callerIsPlatformAdmin(jwt);
    if ("error" in caller) return fail(403, "FUELOS_PERMISSION_DENIED");
    const { station_id: stationId, user_id: userId } = body;
    if (typeof stationId !== "string" || !UUID_RE.test(stationId)) return fail(400, "FUELOS_BAD_REQUEST", "station_id");
    if (typeof userId !== "string" || !UUID_RE.test(userId)) return fail(400, "FUELOS_BAD_REQUEST", "user_id");
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!reason) return fail(400, "FUELOS_REASON_REQUIRED");
    if (!(await deps.isResettable(stationId, userId))) return fail(404, "FUELOS_NOT_FOUND", "member");
    await deps.audit({ actor_id: caller.userId, station_id: stationId, user_id: userId, reason });
    return json({ removed: await deps.removeFactors(userId) });
  } catch (e) {
    console.error(e);
    await deps.onUnexpectedError?.(e);
    return fail(500, "FUELOS_INTERNAL");
  }
}
