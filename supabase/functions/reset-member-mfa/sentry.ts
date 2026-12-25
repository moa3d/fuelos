// FuelOS — report unexpected Edge Function errors to Sentry (project fuelos-edge).
// Design: docs/superpowers/specs/2026-12-16-sentry-error-monitoring-design.md
// The same file sits next to each function's index.ts (each function deploys on its own).
//
// Only unexpected failures are reported (the paths that answer FUELOS_INTERNAL / 500); expected business answers
// (wrong PIN, bad request, permission denied) never reach Sentry. Nothing personal is sent: no request body,
// headers, PIN, email or name — only the function name, region and execution id as tags.
// Monitoring must never break a function: every failure in here is swallowed.
import * as Sentry from "npm:@sentry/deno@11.27.0";

// Public by design (a DSN can only send events into this one project), like the DSNs in the apps.
const DSN = Deno.env.get("SENTRY_DSN") ??
  "https://5326f44ef48a50473f19d44fffd644be@o4512611635691520.ingest.de.sentry.io/4512611639951440";
// SHA-256 of the monitoring test key. Only the hash lives here; the key itself is never committed.
// To rotate: generate a new random key (32+ chars) and put the SHA-256 of it here.
const TEST_KEY_SHA256 = "c422e45b4e01660b9e69326f53b293bf025b977c973cd1dc00f1b5798560583f";
let ready = false;
let initError = "";

function init(): boolean {
  if (ready) return true;
  if (!DSN) return false;
  try {
    // No default integrations: Deno.serve has no per-request scope, so nothing global may leak between requests.
    // SDK v11: `dataCollection` replaces `sendDefaultPii`; every personal category is off.
    Sentry.init({
      dsn: DSN,
      defaultIntegrations: false,
      tracesSampleRate: 0,
      environment: "production",
      // Supabase's edge runtime returns a timer object from setInterval, so the SDK's client-report timer
      // (Deno.unrefTimer) throws "expected f64" and init fails. Client reports are only drop statistics.
      sendClientReports: false,
      // No tracing and no auto-instrumentation here: errors only.
      enableOpenTelemetrySetup: false,
      enableRuntimeChannelInjection: false,
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
        stackFrameVariables: false,
      },
    });
    ready = true;
  } catch (e) {
    ready = false;
    initError = e instanceof Error ? e.message : String(e);
    console.warn("sentry: init failed", initError);
  }
  return ready;
}

/** Reports one unexpected error; resolves to whether Sentry confirmed delivery. Never throws. */
export async function reportError(fn: string, err: unknown): Promise<boolean> {
  try {
    if (!init()) return false;
    Sentry.withScope((scope) => {
      scope.setTag("edge_function", fn); // "function" is a reserved key in Sentry and is dropped
      scope.setTag("region", Deno.env.get("SB_REGION") ?? "unknown");
      scope.setTag("execution_id", Deno.env.get("SB_EXECUTION_ID") ?? "unknown");
      Sentry.captureException(err);
    });
    const sent = await Sentry.flush(2000);
    if (!sent) console.warn("sentry: flush timed out", fn);
    return sent;
  } catch (e) {
    // never let monitoring break the function
    console.warn("sentry: report failed", e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** The monitoring test: header `x-fuelos-sentry-test` whose SHA-256 is TEST_KEY_SHA256. */
export async function isSentryTest(req: Request): Promise<boolean> {
  const key = req.headers.get("x-fuelos-sentry-test");
  if (!key || key.length < 32) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") === TEST_KEY_SHA256;
}

/** Sends a labelled test error and answers 200, so the owner can see each function arrive in Sentry. */
export async function sentryTestResponse(fn: string): Promise<Response> {
  const sent = await reportError(fn, new Error(`FuelOS Sentry test (edge, ${fn})`));
  return new Response(JSON.stringify({ ok: sent, test: true, function: fn, ...(initError ? { init_error: initError } : {}) }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
