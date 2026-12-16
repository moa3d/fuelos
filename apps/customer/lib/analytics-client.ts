// Browser-side wrappers around posthog-js.
// All calls are no-ops when the env key is missing; every call is wrapped in try/catch.
// Import from here in components — never call posthog.capture directly.
import posthog from "posthog-js";
import { analyticsEnabled, type AnalyticsEvent } from "./analytics";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

export function track(
  event: AnalyticsEvent,
  props?: Record<string, string | number | boolean>,
): void {
  try {
    if (!analyticsEnabled(KEY)) return;
    posthog.capture(event, props);
  } catch {}
}

export function identifyCustomer(userId: string): void {
  try {
    if (!analyticsEnabled(KEY)) return;
    posthog.identify(userId);
  } catch {}
}

export function resetAnalytics(): void {
  try {
    if (!analyticsEnabled(KEY)) return;
    posthog.reset();
  } catch {}
}
