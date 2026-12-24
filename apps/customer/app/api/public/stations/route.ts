// GET /api/public/stations — cached wrapper around public_stations() for guest directory (T1/T2).
// Anon-callable; never leaks service-role key or non-public data.
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";

export const revalidate = 30;

function supabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false } },
  );
}

// Never return the raw database error to the client — the direct-Supabase fallback in the loader only
// needs to know this route failed, not why. The real error still reaches Sentry for us to see.
export async function GET() {
  try {
    const { data, error } = await supabase()
      .rpc("public_stations")
      .abortSignal(AbortSignal.timeout(10_000));
    if (error) throw error;
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" },
    });
  } catch (e) {
    Sentry.captureException(e);
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
