# Sentry Error Monitoring (four apps) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send every unexpected error from the customer, owner, worker and admin apps to their own Sentry project,
without personal data, with readable stack traces, and prove it with a preview-only test page per app.

**Architecture:** `@sentry/nextjs` in each app (client, server and edge runtimes, `onRequestError`, `global-error`).
One shared module in `@fuelos/core` decides which errors are expected (dropped) and scrubs events; every app's
`beforeSend` calls it. DSNs are constants in core (public by design); the source-map upload token lives only in Vercel.
The Supabase Edge Functions are instrumented by Cowork separately (project `fuelos-edge`); do not touch `supabase/`.

**Tech Stack:** Next.js 16 (`--webpack` builds), `@sentry/nextjs@^11.27.0` (v11), Serwist (worker app), `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-sentry-error-monitoring-design.md`

## Global Constraints

- Sentry org `fuelos` (EU region). Projects and DSNs:
  - customer: `fuelos-customer` · `https://a8abfb9f56ae6d11fa5a4e281668def3@o4512611635691520.ingest.de.sentry.io/4512611639296080`
  - owner-web: `fuelos-owner` · `https://5123cc72a6a7ee86ce1bc005c1965181@o4512611635691520.ingest.de.sentry.io/4512611639492688`
  - worker: `fuelos-worker` · `https://21a3f044cbce8bb8c84a394368a5d447@o4512611635691520.ingest.de.sentry.io/4512611639623760`
  - admin: `fuelos-admin` · `https://33fdcddf2104a4bfeae71507abec0052@o4512611635691520.ingest.de.sentry.io/4512611639754832`
- Init options in every runtime: `dataCollection: FUELOS_DATA_COLLECTION` (from Task 1; SDK v11 has no
  `sendDefaultPii`, and its defaults collect user info, cookies, headers, bodies and query params), `tracesSampleRate: 0.1`, no Session Replay integration,
  `environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development"`, `enabled: process.env.NODE_ENV === "production"`,
  `beforeSend: fuelosBeforeSend`.
- `withSentryConfig` options: `org: "fuelos"`, the app's `project`, `authToken: process.env.SENTRY_AUTH_TOKEN`,
  `silent: !process.env.CI`, `widenClientFileUpload: true`, `tunnelRoute: "/monitoring"`. A build without the token
  must still succeed (it just skips the upload).
- Context: `Sentry.setUser({ id })` only (never name, email, phone); tags `app` (`customer` | `owner` | `worker` |
  `admin`), `role`, `station_id` where the app knows them. Clear with `Sentry.setUser(null)` on sign-out.
- Never edit `supabase/`; run no database commands. (Cowork has already changed, deployed and verified the Edge
  Functions; Task 6 only commits those files as they are.) Branch `feat/sentry-monitoring` from `main`; PR at the end; never
  merge, never push to `main`.
- Tests: `npm test -w packages/core` and each app's `npm test`, `npm run lint`, `npm run build`.

## Review Focus

- Expected business errors (wrong PIN, not enough points, feature off, permission denied) must not reach Sentry.
- The worker app offline: failed syncs while `navigator.onLine === false` must not flood Sentry; the service worker must
  not cache or intercept `/monitoring`.
- The customer app already has `instrumentation-client.ts` (PostHog): both must keep working from the same file,
  including `onRouterTransitionStart`.
- `/sentry-test` must answer 404 in production (`NEXT_PUBLIC_VERCEL_ENV === "production"`).
- No PIN, password, token, QR code, email, phone or name in any event (pinned by `scrubEvent` tests).

---

### Task 1: Shared filter and scrubber in `@fuelos/core`

**Files:** Create `packages/core/src/monitoring.ts`, `packages/core/src/monitoring.test.ts`; modify `packages/core/src/index.ts`.

**Interfaces — Produces:** `SENTRY_DSN: { customer: string; owner: string; worker: string; admin: string }` (values
above); `isExpectedError(err: unknown, online: boolean): boolean`; `scrubEvent<T extends object>(event: T): T`;
`fuelosBeforeSend<T extends { exception?: unknown }>(event: T, hint: { originalException?: unknown }): T | null`;
`FUELOS_DATA_COLLECTION` — exactly `{ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
urlQueryParams: false, graphQL: { document: false, variables: false }, genAI: { inputs: false, outputs: false },
mcp: { inputs: false, outputs: false }, databaseQueryData: false, queues: false, stackFrameVariables: false }`, typed
without importing Sentry but assignable to Sentry's `DataCollection` (type `httpBodies` as
`Array<"incomingRequest" | "outgoingRequest" | "incomingResponse" | "outgoingResponse">`; no `as const`).

- [ ] **Step 1: Failing tests** in `monitoring.test.ts`:

```ts
test("known FUELOS codes are expected", () => {
  assert.equal(isExpectedError({ message: "FUELOS_PIN_INVALID" }, true), true);
  assert.equal(isExpectedError(new Error("FUELOS_INSUFFICIENT_POINTS"), true), true);
  assert.equal(isExpectedError({ code: "42501", message: "permission denied" }, true), true);
  assert.equal(isExpectedError(new Error("FUELOS_SOMETHING_NEW"), true), false);
  assert.equal(isExpectedError(new TypeError("Cannot read properties of undefined"), true), false);
});
test("network failures are expected only when offline", () => {
  assert.equal(isExpectedError(new TypeError("Failed to fetch"), false), true);
  assert.equal(isExpectedError(new TypeError("Failed to fetch"), true), false);
});
test("scrubEvent removes sensitive keys and keeps only user.id", () => {
  const out = scrubEvent({
    user: { id: "u1", email: "a@b.c", username: "x", ip_address: "1.2.3.4" },
    extra: { pin: "1234", qr_token: "ABC", note: "ok", nested: { password: "p", phone: "09" } },
    request: { url: "/x", data: { full_name: "معد" }, cookies: { a: "b" }, headers: { authorization: "t" } },
    breadcrumbs: [{ data: { access_token: "t", step: 2 } }],
    contexts: { browser: { name: "Chrome" } },
  });
  assert.deepEqual(out.user, { id: "u1" });
  assert.deepEqual(out.extra, { note: "ok", nested: {} });
  assert.equal(out.request.data, undefined);
  assert.equal(out.request.cookies, undefined);
  assert.equal(out.request.headers, undefined);
  assert.deepEqual(out.breadcrumbs[0].data, { step: 2 });
  assert.deepEqual(out.contexts, { browser: { name: "Chrome" } });
});
test("data collection turns every personal category off", () => {
  assert.equal(FUELOS_DATA_COLLECTION.userInfo, false);
  assert.equal(FUELOS_DATA_COLLECTION.cookies, false);
  assert.equal(FUELOS_DATA_COLLECTION.httpHeaders, false);
  assert.deepEqual(FUELOS_DATA_COLLECTION.httpBodies, []);
  assert.equal(FUELOS_DATA_COLLECTION.urlQueryParams, false);
  assert.equal(FUELOS_DATA_COLLECTION.stackFrameVariables, false);
});
test("fuelosBeforeSend drops expected errors", () => {
  assert.equal(fuelosBeforeSend({}, { originalException: new Error("FUELOS_PIN_LOCKED") }), null);
  assert.notEqual(fuelosBeforeSend({}, { originalException: new Error("boom") }), null);
});
```

- [ ] **Step 2:** `npm test -w packages/core` → FAIL (module missing).
- [ ] **Step 3: Implement.** `isExpectedError` reads `message`/`code` from the error and uses the existing
  `isKnownError` from `errors.ts`; a `TypeError` whose message contains `fetch`/`NetworkError`/`Load failed` is
  expected only when `online` is false. `scrubEvent` deletes keys matching
  `/pin|pass(word)?|token|secret|qr|email|phone|name|authorization|cookie/i` inside `extra`, `request.data` (drop it
  whole), `breadcrumbs[].data`, removes `request.cookies` and `request.headers`, and reduces `user` to `{ id }`; it never
  touches `contexts` or `tags`. `fuelosBeforeSend` returns `null` for expected errors (using
  `typeof navigator === "undefined" ? true : navigator.onLine`), else `scrubEvent(event)`. No Sentry import in core.
- [ ] **Step 4:** `npm test -w packages/core` → PASS. **Step 5:** commit `feat(core): sentry filter and scrubber`.

### Task 2: App recipe, applied to the customer app

**Files (customer):** Create `sentry.server.config.ts`, `sentry.edge.config.ts`, `instrumentation.ts`,
`app/global-error.tsx`, `app/sentry-test/page.tsx`, `app/sentry-test/api/route.ts`; modify `instrumentation-client.ts`,
`next.config.ts`, `package.json`, and the places that set/clear the signed-in user.

- [ ] **Step 1:** Add `@sentry/nextjs`. Client init goes in the existing `instrumentation-client.ts` next to PostHog
  (keep `onRouterTransitionStart` calling both PostHog and `Sentry.captureRouterTransitionStart`). Server and edge
  configs call the same init options. `instrumentation.ts` `register()` imports the right config per
  `NEXT_RUNTIME` and exports `onRequestError = Sentry.captureRequestError`. `global-error.tsx` captures and shows the
  app's normal Arabic fallback («حدث خطأ غير متوقع — حاول مرة أخرى»).
- [ ] **Step 2:** Wrap the existing `nextConfig` (keep the PostHog rewrites) with `withSentryConfig` and the Global
  Constraints options, project `fuelos-customer`.
- [ ] **Step 3:** Context: tag `app: "customer"`, `role: "customer"`; `setUser({ id })` where the app already calls
  `identifyCustomer`; `setUser(null)` where it calls `resetAnalytics`.
- [ ] **Step 4:** `/sentry-test`: a client page with one button «إرسال خطأ تجريبي» that throws
  `new Error("FuelOS Sentry test (customer, client)")`, and a link that calls `/sentry-test/api`, whose GET throws
  `new Error("FuelOS Sentry test (customer, server)")`. Both call `notFound()` / return 404 when
  `process.env.NEXT_PUBLIC_VERCEL_ENV === "production"`.
- [ ] **Step 5:** `npm test`, `npm run lint`, `npm run build` for the customer app → PASS. Commit
  `feat(customer): sentry error monitoring`.

### Task 3: Owner app (`apps/owner-web`, project `fuelos-owner`)

- [ ] Apply the Task 2 recipe (new `instrumentation-client.ts`). Context: tag `app: "owner"`, `role` and `station_id`
  from the office session; `setUser({ id })` on sign-in, `setUser(null)` on sign-out. Test page messages say `owner`.
  Verify (test, lint, build) and commit `feat(owner-web): sentry error monitoring`.

### Task 4: Admin app (`apps/admin`, project `fuelos-admin`)

- [ ] Apply the recipe. Tag `app: "admin"`, `role: "platform"`. Test page messages say `admin`. Verify and commit
  `feat(admin): sentry error monitoring`.

### Task 5: Worker app (`apps/worker`, project `fuelos-worker`)

- [ ] Apply the recipe. Compose `withSentryConfig(withSerwist(nextConfig), …)`. Make sure `app/sw.ts` neither precaches
  nor serves `/monitoring` and `/sentry-test` (network only). Tag `app: "worker"`, `role` and `station_id` from the PIN
  session; `setUser({ id })` after PIN login, `setUser(null)` on sign-out. Test page messages say `worker`. Verify and
  commit `feat(worker): sentry error monitoring`.

### Task 6: Verify and open the PR

- [ ] Run tests, lint and build for core and all four apps.
- [ ] Commit, unchanged, the Edge Function files Cowork left in the working tree (already deployed and verified):
  `supabase/functions/*/sentry.ts`, the edited `index.ts`/`handler.ts`/`handler.test.ts` files and the new
  `supabase/functions/push-dispatch/index.ts`. Run `node --test supabase/functions/onboard-station/handler.test.ts
  supabase/functions/invite-station-member/handler.test.ts` (22 pass), then
  `git add supabase/functions && git commit -m "feat(edge): report unexpected Edge Function errors to Sentry (deployed)"`.
- [ ] Ask the owner whether he has added `SENTRY_AUTH_TOKEN` to the four Vercel projects (Production and Preview);
  push `feat/sentry-monitoring`, open a PR titled «مراقبة الأخطاء بـ Sentry في التطبيقات الأربعة» linking the spec, and
  report the four preview links with `/sentry-test` appended. Do not merge.
