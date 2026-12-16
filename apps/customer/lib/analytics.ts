// Pure analytics types and guards — no browser or posthog-js imports.
// Safe to import in node --test.

export type AnalyticsEvent =
  | "station_opened"
  | "directions_clicked"
  | "nearest_clicked"
  | "fuel_filter_changed"
  | "card_shown"
  | "rewards_opened"
  | "complaint_sent"
  | "signup_completed"
  | "name_saved";

export const ANALYTICS_EVENTS: readonly AnalyticsEvent[] = [
  "station_opened",
  "directions_clicked",
  "nearest_clicked",
  "fuel_filter_changed",
  "card_shown",
  "rewards_opened",
  "complaint_sent",
  "signup_completed",
  "name_saved",
];

export function analyticsEnabled(key: string | undefined): key is string {
  return typeof key === "string" && key.startsWith("phc_");
}
