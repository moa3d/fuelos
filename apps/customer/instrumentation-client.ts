import * as Sentry from "@sentry/nextjs";
import posthog from "posthog-js";
import { FUELOS_DATA_COLLECTION, SENTRY_DSN, fuelosBeforeSend } from "@fuelos/core";
import { analyticsEnabled } from "./lib/analytics";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

// PostHog
try {
  if (analyticsEnabled(KEY)) {
    posthog.init(KEY, {
      api_host: "/ingest",
      ui_host: "https://eu.posthog.com",
      person_profiles: "identified_only",
      capture_pageview: false,
      session_recording: { maskAllInputs: true },
    });
    posthog.capture("$pageview");
  }
} catch {}

// Sentry
Sentry.init({
  dsn: SENTRY_DSN.customer,
  dataCollection: FUELOS_DATA_COLLECTION,
  tracesSampleRate: 0.1,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development",
  enabled: process.env.NODE_ENV === "production",
  beforeSend: fuelosBeforeSend,
  integrations: [],
});
Sentry.setTag("app", "customer");
Sentry.setTag("role", "customer");

export function onRouterTransitionStart(url: string): void {
  try {
    if (analyticsEnabled(KEY)) {
      posthog.capture("$pageview", { $current_url: url });
    }
  } catch {}
  Sentry.captureRouterTransitionStart(url, "push");
}
