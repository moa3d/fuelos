// GET /api/public/stations — cached wrapper around public_stations() for guest directory (T1/T2).
// Anon-callable; never leaks service-role key or non-public data.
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
    .rpc("public_stations")
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data, {
    headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" },
  });
}
