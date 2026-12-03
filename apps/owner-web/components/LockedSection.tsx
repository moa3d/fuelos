"use client";
// Rendered in place of a section's content when the feature gate is "locked".
import { FEATURE_DISABLED_MESSAGE } from "@fuelos/core";
import { AlertBanner } from "@fuelos/ui";
import Link from "next/link";

export function LockedSection() {
  return (
    <AlertBanner tone="info" title={FEATURE_DISABLED_MESSAGE}>
      <Link href="/support" className="underline">تواصل مع الدعم</Link>
    </AlertBanner>
  );
}
