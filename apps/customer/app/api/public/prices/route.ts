// GET /api/public/prices — cached wrapper around public_station_prices view for guest price board (C1).
// Anon-callable; returns the same columns loadPrices() selects — no extra data exposed.
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const revalidate = 30;

function supabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export async function GET() {
  const { data, error } = await supabase()
    .from("public_station_prices")
    .select("station_id, station_name, city, currency_code, product_id, product_name, price, price_updated_at, availability, availability_source, availability_updated_at, lat, lng")
    .order("station_name")
    .order("product_name")
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data, {
    headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" },
  });
}
