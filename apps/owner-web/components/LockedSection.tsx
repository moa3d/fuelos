"use client";
// Rendered in place of a section's content when the feature gate is "locked".
import { FEATURE_DISABLED_MESSAGE } from "@fuelos/core";
import { AlertBanner } from "@fuelos/ui";

export function LockedSection() {
  return (
    <AlertBanner tone="info" title={FEATURE_DISABLED_MESSAGE} />
  );
}
