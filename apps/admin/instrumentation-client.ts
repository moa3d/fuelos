import * as Sentry from "@sentry/nextjs";
import { FUELOS_DATA_COLLECTION, SENTRY_DSN, fuelosBeforeSend } from "@fuelos/core";

Sentry.init({
  dsn: SENTRY_DSN.admin,
  dataCollection: FUELOS_DATA_COLLECTION,
  tracesSampleRate: 0.1,
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development",
  enabled: process.env.NODE_ENV === "production",
  beforeSend: fuelosBeforeSend,
  integrations: [],
});
Sentry.setTag("app", "admin");
Sentry.setTag("role", "platform");

export function onRouterTransitionStart(url: string): void {
  Sentry.captureRouterTransitionStart(url, "push");
}
