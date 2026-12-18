// GET /api/public/ads — cached wrapper around active_ads() for sponsor banners.
// Longer TTL (120 s) since ad rotations are less time-sensitive than prices.
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const revalidate = 120;

function supabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export async function GET() {
  const { data, error } = await supabase()
    .rpc("active_ads")
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data, {
    headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=120" },
  });
}
