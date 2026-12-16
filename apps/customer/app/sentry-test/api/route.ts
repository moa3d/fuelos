import { notFound } from "next/navigation";
import { NextResponse } from "next/server";

export function GET() {
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production") notFound();
  throw new Error("FuelOS Sentry test (customer, server)");
  return NextResponse.json({ ok: true });
}
