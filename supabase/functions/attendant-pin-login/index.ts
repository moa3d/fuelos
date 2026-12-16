// FuelOS — attendant PIN login on a registered device (screen L2).
//
// POST { action: "roster", device_id, device_secret }
//   → { station: { id, name }, members: [{ user_id, display_name, role }], sales_enabled: boolean }
// POST { action: "login", device_id, device_secret, user_id, pin }
//   → { session: { access_token, refresh_token, expires_at, expires_in, token_type }, user_id, station_id }
// Errors → { error: { code: "FUELOS_*", ... } }. The app maps the code to Arabic; never show it raw.
//
// The device secret comes from issue_device_credential() (migration 20260925000100). PIN checks,
// lockout and audit happen in the database (verify_member_pin); this function only turns a verified
// user into a Supabase session. Deploy with --no-verify-jwt: the caller has no session yet, and the
// device secret is what authenticates the request.
//
// Sales switch (2026-12-02): when the station's `sales` section is switched off, device_roster lists only the workers
// who still have a shift open (or reopened) there and flags `sales_enabled: false`, so the app can show the PIN list and
// such a worker can sign in to close the shift (a switch-off must never strand an open shift). When nobody has an open
// shift the answer is FUELOS_SALES_NOT_ENABLED (403). login follows the same list: with sales off, only a listed worker
// may sign in.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { isSentryTest, reportError, sentryTestResponse } from "./sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET_RE = /^[0-9a-f]{64}$/;
const PIN_RE = /^[0-9]{4,6}$/;

const STATUS: Record<string, number> = {
  FUELOS_BAD_REQUEST: 400,
  FUELOS_DEVICE_NOT_REGISTERED: 401,
  FUELOS_PIN_INVALID: 401,
  FUELOS_SALES_NOT_ENABLED: 403,
  FUELOS_PIN_NOT_SET: 404,
  FUELOS_PIN_LOCKED: 423,
  FUELOS_PIN_LOGIN_UNAVAILABLE: 409,
  FUELOS_INTERNAL: 500,
};

// CORS: the worker PWA (and later the Capacitor app) calls this from a browser. The request is
// authenticated by the device secret in the JSON body, not by cookies or other ambient credentials,
// so allowing any origin adds no exposure — and an origin allowlist would break new app domains.
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function fail(code: string, extra: Record<string, unknown> = {}): Response {
  return json({ error: { code, ...extra } }, STATUS[code] ?? 400);
}

type RpcResult = { ok: boolean; code?: string; [k: string]: unknown };

async function rpc(name: string, args: Record<string, unknown>): Promise<RpcResult> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as RpcResult;
}

async function roster(deviceId: string, secret: string): Promise<Response> {
  const res = await rpc("device_roster", { p_device_id: deviceId, p_secret: secret });
  if (!res.ok) return fail(res.code!);
  return json({ station: res.station, members: res.members, sales_enabled: res.sales_enabled !== false });
}

async function login(deviceId: string, secret: string, userId: string, pin: string): Promise<Response> {
  const gate = await rpc("device_roster", { p_device_id: deviceId, p_secret: secret });
  if (!gate.ok) return fail(gate.code!);
  // sales switched off: the roster only lists workers with an open shift, and only they may sign in
  if (gate.sales_enabled === false) {
    const members = (gate.members ?? []) as { user_id: string }[];
    if (!members.some((m) => m.user_id === userId)) return fail("FUELOS_SALES_NOT_ENABLED");
  }

  const res = await rpc("verify_member_pin", {
    p_device_id: deviceId, p_secret: secret, p_user: userId, p_pin: pin,
  });
  if (!res.ok) {
    const { ok: _ok, code, ...detail } = res;
    return fail(code!, detail);
  }

  // Mint a session without sending anything: generate a magic-link token server-side and redeem it.
  const { data: userData, error: userErr } = await admin.auth.admin.getUserById(userId);
  if (userErr || !userData?.user) {
    throw new Error(`getUserById(${userId}): ${userErr?.message ?? "no user returned"}`);
  }
  const email = userData.user.email;
  if (!email) {
    // Attendant accounts need an email (it can be a placeholder address) for this flow.
    console.warn(`attendant ${userId} has no email; PIN login cannot mint a session`);
    return fail("FUELOS_PIN_LOGIN_UNAVAILABLE");
  }
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (linkErr || !link?.properties?.hashed_token) throw new Error(`generateLink: ${linkErr?.message}`);

  const anon = createClient(SUPABASE_URL, ANON_KEY, noSession);
  const { data: verified, error: otpErr } = await anon.auth.verifyOtp({
    type: "email", token_hash: link.properties.hashed_token,
  });
  if (otpErr || !verified.session) throw new Error(`verifyOtp: ${otpErr?.message}`);

  const s = verified.session;
  return json({
    session: {
      access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: s.expires_at, expires_in: s.expires_in, token_type: s.token_type,
    },
    user_id: res.user_id,
    station_id: res.station_id,
  });
}

Deno.serve(async (req) => {
  // Browser preflight (the app sends `apikey` and `Content-Type: application/json`).
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (await isSentryTest(req)) return await sentryTestResponse("attendant-pin-login");
  if (req.method !== "POST") return fail("FUELOS_BAD_REQUEST", { detail: "POST only" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("FUELOS_BAD_REQUEST", { detail: "invalid JSON" });
  }

  const { action, device_id, device_secret, user_id, pin } = body;
  if (typeof device_id !== "string" || device_id.length === 0 || device_id.length > 128 ||
      typeof device_secret !== "string" || !SECRET_RE.test(device_secret)) {
    return fail("FUELOS_DEVICE_NOT_REGISTERED");
  }

  try {
    if (action === "roster") return await roster(device_id, device_secret);
    if (action === "login") {
      if (typeof user_id !== "string" || !UUID_RE.test(user_id)) {
        return fail("FUELOS_BAD_REQUEST", { detail: "user_id" });
      }
      // A malformed PIN is still sent to the database so it counts as a failed attempt.
      return await login(device_id, device_secret, user_id, typeof pin === "string" && PIN_RE.test(pin) ? pin : "");
    }
    return fail("FUELOS_BAD_REQUEST", { detail: "action must be roster or login" });
  } catch (e) {
    console.error(e);
    await reportError("attendant-pin-login", e);
    return fail("FUELOS_INTERNAL");
  }
});
