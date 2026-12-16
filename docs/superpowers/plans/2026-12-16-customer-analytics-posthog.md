# Customer App Analytics (PostHog) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send page views, clicks, a fixed set of named events and masked session recordings from the customer app
to PostHog Cloud EU, identifying signed-in customers by user id only.

**Architecture:** `posthog-js` initialised once on the client (Next.js `instrumentation-client.ts`, following PostHog's
current Next.js guide), events proxied through a Next.js rewrite at `/ingest`. All event names live in one typed module
`lib/analytics.ts`; components call `track()` from there, never `posthog.capture` directly.

**Tech Stack:** Next.js 16, React 19, `posthog-js` (latest stable), Vercel env vars, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-customer-analytics-posthog-design.md`

## Global Constraints

- Only `apps/customer` changes. Never touch `supabase/`, run no database commands.
- Env vars: `NEXT_PUBLIC_POSTHOG_KEY` (project API key, `phc_…`) and `NEXT_PUBLIC_POSTHOG_HOST=https://eu.i.posthog.com`.
  Never commit the key; add it to the `fuelos-customer` Vercel project (Production and Preview) with the Vercel CLI
  from the value the owner pastes when asked.
- Init options: `api_host: "/ingest"`, `ui_host: "https://eu.posthog.com"`, `person_profiles: "identified_only"`,
  page views on history changes (PostHog's current Next.js defaults), `session_recording.maskAllInputs: true`.
- Proxy rewrites in `next.config.ts`: `/ingest/static/:path*` → `https://eu-assets.i.posthog.com/static/:path*`,
  `/ingest/:path*` → `https://eu.i.posthog.com/:path*`; `skipTrailingSlashRedirect: true`.
- Never send name, email or phone. `identify(userId)` only; `reset()` on sign-out.
- Elements never recorded (`className` gets `ph-no-capture`): the QR card and its code on `/card`, the email and name
  on `/account`, the name field on `/name`.
- Tests: `npm test -w apps/customer`, `npm run lint -w apps/customer`, `npm run build -w apps/customer`.
- Branch `feat/customer-analytics` from `main`; PR at the end; never merge, never push to `main`.

## Review Focus

- Key missing (local dev, a preview without the env var): the app works exactly as before, no console errors, no
  network calls to PostHog.
- A customer who signs out and another who signs in on the same phone must not be merged into one person (`reset()`).
- Ad blocker on: events still arrive through `/ingest` (check in the preview with a blocker enabled).
- Session replay on `/card` shows a blank box where the QR and code are.
- Analytics must never block or slow a page: init failures are swallowed.

---

### Task 1: Analytics module and set-up

**Files:**
- Create: `apps/customer/lib/analytics.ts`, `apps/customer/lib/analytics.test.ts`, `apps/customer/instrumentation-client.ts`
- Modify: `apps/customer/next.config.ts`, `apps/customer/package.json`

**Interfaces:**
- Produces: `type AnalyticsEvent = "station_opened" | "directions_clicked" | "nearest_clicked" | "fuel_filter_changed"
  | "card_shown" | "rewards_opened" | "complaint_sent" | "signup_completed" | "name_saved"`;
  `ANALYTICS_EVENTS: readonly AnalyticsEvent[]`; `analyticsEnabled(key: string | undefined): boolean`;
  `track(event: AnalyticsEvent, props?: Record<string, string | number | boolean>): void`;
  `identifyCustomer(userId: string): void`; `resetAnalytics(): void`.

- [ ] **Step 1: Write the failing tests** in `lib/analytics.test.ts` for the pure parts:

```ts
test("analyticsEnabled", () => {
  assert.equal(analyticsEnabled(undefined), false);
  assert.equal(analyticsEnabled(""), false);
  assert.equal(analyticsEnabled("phc_abc123"), true);
  assert.equal(analyticsEnabled("not-a-key"), false);
});
test("event names are snake_case and unique", () => {
  assert.equal(new Set(ANALYTICS_EVENTS).size, ANALYTICS_EVENTS.length);
  for (const e of ANALYTICS_EVENTS) assert.match(e, /^[a-z]+(_[a-z]+)*$/);
  assert.equal(ANALYTICS_EVENTS.length, 9);
});
```

  Keep the `posthog-js` import out of the module the test loads (put `track`/`identifyCustomer`/`resetAnalytics` in
  `lib/analytics-client.ts` if needed so `node --test` never imports a browser package).
- [ ] **Step 2: Run `npm test -w apps/customer`.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the pure module, the client wrappers (no-ops when `analyticsEnabled` is false; every call in
  `try/catch`), `instrumentation-client.ts` with the Global Constraints init options, the rewrites, and add
  `posthog-js` to `apps/customer/package.json`.
- [ ] **Step 4: Run `npm test -w apps/customer && npm run lint -w apps/customer && npm run build -w apps/customer`.**
  Expected: PASS.
- [ ] **Step 5: Commit** `feat(customer): posthog set-up behind env key, eu proxy`.

### Task 2: Identify, events and privacy masks

**Files:**
- Modify: `apps/customer/app/page.tsx`, `apps/customer/app/(private)/layout.tsx`, `apps/customer/app/station/[id]/page.tsx`,
  `apps/customer/app/(private)/card/page.tsx`, `apps/customer/app/(private)/rewards/page.tsx`,
  `apps/customer/app/(private)/complaints/page.tsx`, `apps/customer/app/(private)/account/page.tsx`,
  `apps/customer/app/login/page.tsx`, `apps/customer/app/name/page.tsx`, `apps/customer/components/StationTile.tsx`

- [ ] **Step 1: Identify / reset:** call `identifyCustomer(userId)` wherever `customerAccess()` returns a customer
  (home page and private layout); call `resetAnalytics()` right before every `signOut()`.
- [ ] **Step 2: Events** (props in braces, nothing else):
  `station_opened {station_id}` when the station page has loaded; `directions_clicked {station_id}` on «الاتجاهات»;
  `nearest_clicked` on «الأقرب إليّ»; `fuel_filter_changed {fuel}` on a fuel chip; `card_shown` when `/card` renders
  the card; `rewards_opened` on `/rewards` load; `complaint_sent {station_id}` after a complaint saves successfully;
  `signup_completed` after a successful sign-up; `name_saved {mode: "first" | "edit"}` after `/name` saves.
- [ ] **Step 3: Masks:** add `ph-no-capture` to the QR card and its code (`/card`), the email and name block (`/account`),
  and the name input (`/name`).
- [ ] **Step 4: Run `npm test -w apps/customer && npm run lint -w apps/customer && npm run build -w apps/customer`.**
  Expected: PASS.
- [ ] **Step 5: Commit** `feat(customer): analytics events, identify by id, privacy masks`.

### Task 3: Env vars, verify, PR

- [ ] **Step 1:** Ask the owner to paste the PostHog project API key, then add `NEXT_PUBLIC_POSTHOG_KEY` and
  `NEXT_PUBLIC_POSTHOG_HOST` to the `fuelos-customer` Vercel project (Production and Preview) with the Vercel CLI.
- [ ] **Step 2:** Push `feat/customer-analytics`, open a PR titled «تطبيق الزبون: تحليلات PostHog», linking the spec.
- [ ] **Step 3:** Open the preview, browse a few pages, and confirm the requests to `/ingest/...` return 200 (browser
  Network tab). Check the Review Focus list. Do not merge. Report the preview link, and tell the owner to check the
  «Activity» page of his PostHog project for the new events.
