// GET /api/health — liveness check for the owner-web app.
// No auth required; uses anon key only. Never leaks keys or row data.
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { statusOf, type CheckResult } from "@fuelos/core";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

export const dynamic = "force-dynamic";

async function checkDb(): Promise<CheckResult> {
  const t0 = Date.now();
  try {
    const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { error } = await sb
      .from("public_station_prices")
      .select("station_id")
      .limit(1)
      .abortSignal(AbortSignal.timeout(3_000));
    return { ok: !error, latencyMs: Date.now() - t0 };
  } catch {
    return { ok: false, latencyMs: Date.now() - t0 };
  }
}

async function checkAuth(): Promise<CheckResult> {
  const t0 = Date.now();
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: SUPABASE_ANON_KEY },
      signal: AbortSignal.timeout(3_000),
    });
    return { ok: res.ok, latencyMs: Date.now() - t0 };
  } catch {
    return { ok: false, latencyMs: Date.now() - t0 };
  }
}

export async function GET() {
  const [db, auth] = await Promise.all([checkDb(), checkAuth()]);
  const status = statusOf({ db, auth });
  return NextResponse.json(
    { status, checks: { db, auth }, app: "owner-web", ts: new Date().toISOString() },
    {
      status: status === "down" ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
