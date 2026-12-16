import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // workspace packages ship TypeScript source
  transpilePackages: ["@fuelos/ui", "@fuelos/core"],
};

export default withSentryConfig(nextConfig, {
  org: "fuelos",
  project: "fuelos-admin",
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  tunnelRoute: "/monitoring",
});
