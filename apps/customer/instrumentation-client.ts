import posthog from "posthog-js";
import { analyticsEnabled } from "./lib/analytics";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

try {
  if (analyticsEnabled(KEY)) {
    posthog.init(KEY, {
      api_host: "/ingest",
      ui_host: "https://eu.posthog.com",
      person_profiles: "identified_only",
      capture_pageview: false,
      session_recording: { maskAllInputs: true },
    });
    // Capture initial page view on first load.
    posthog.capture("$pageview");
  }
} catch {}

export function onRouterTransitionStart(url: string): void {
  try {
    if (analyticsEnabled(KEY)) {
      posthog.capture("$pageview", { $current_url: url });
    }
  } catch {}
}
