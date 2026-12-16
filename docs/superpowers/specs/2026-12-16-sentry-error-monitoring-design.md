# Error Monitoring with Sentry: Design (short)

Date: 2026-12-16 · Status: approved by the product owner ("موافق") · Author: Cowork · Builders: Claude Code (apps), Cowork (Edge Functions)

## Intent

Nothing watches for errors today: the owner only learns a screen broke when someone tells him. He wants every unexpected
error in the whole system (four apps and the server functions) to reach him, so he can fix it before people complain,
and he wants to test that this monitoring works end to end.

## Decisions

- **Sentry, free Developer plan** (5,000 errors a month, one user) on the owner's own account.
- **Five Sentry projects:** `fuelos-customer`, `fuelos-owner`, `fuelos-worker`, `fuelos-admin` (Next.js) and
  `fuelos-edge` (Deno, for the Supabase Edge Functions `attendant-pin-login`, `push-dispatch`, `onboard-station`,
  `invite-station-member`, `release-upload`).
- **Only unexpected errors are sent.** An error whose code is a known `FUELOS_*` code that `errorMessage` in
  `@fuelos/core` turns into an Arabic message (wrong PIN, not enough points, feature disabled, …) is an expected
  business answer and is dropped. Network failures while the device is offline are dropped too.
- **Privacy:** every `dataCollection` category off (Sentry SDK v11 replaced `sendDefaultPii` with `dataCollection`, whose
  defaults collect user info, cookies, headers, bodies and query params); no request bodies, cookies or headers; keys that look like a PIN, password,
  token, secret, QR code, email, phone or name are removed before sending. Context sent: internal user id, role
  (customer / attendant / shift_manager / accountant / owner / platform), station id, app name.
- **Session replay off in Sentry** (PostHog already records the customer app; office apps hold financial data).
  Tracing at 10% to stay inside the free tier.
- **Readable stack traces:** source maps uploaded at build time with an org auth token stored only in Vercel.
- **Alerts:** Sentry's default email to the owner on every new issue.
- **Test:** a preview-only page `/sentry-test` in each app throws a labelled test error (it answers 404 in production);
  a secret-guarded test call does the same for the Edge Functions. Each test must appear in its Sentry project.

## Non-goals

- No database-level error capture (Postgres errors reach Sentry only through the app or function that called them).
- No uptime or latency monitoring, no Slack alerts, no paid plan.

## Calls made by Cowork

- The DSNs are written in the repo (a DSN is public by design and ships in the browser anyway); only the auth token is
  secret and lives in Vercel.
- Shared logic (expected-error filter, scrubbing) lives once in `@fuelos/core` so the four apps behave the same.
- Cowork creates the five projects through the Sentry connector and instruments the Edge Functions itself.
