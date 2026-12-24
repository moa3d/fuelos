// GET /api/public/prices — cached wrapper around public_station_prices view for guest price board (C1).
// Anon-callable; returns the same columns loadPrices() selects — no extra data exposed.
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
      .from("public_station_prices")
      .select("station_id, station_name, city, currency_code, product_id, product_name, price, price_updated_at, availability, availability_source, availability_updated_at, lat, lng")
      .order("station_name")
      .order("product_name")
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
