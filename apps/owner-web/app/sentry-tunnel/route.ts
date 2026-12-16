// Sentry's managed tunnel on Vercel. Without this file @sentry/nextjs writes an untyped app/sentry-tunnel/route.js during Vercel builds, which fails the type check.
export { POST } from "@sentry/nextjs/tunnel";
