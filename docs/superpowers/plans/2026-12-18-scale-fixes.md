# Scale Fixes (app code) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task (one fresh implementer per task, one fresh reviewer per task, then one whole-branch review). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the app-side findings of `docs/superpowers/audits/2026-12-18-scale-audit.md` that matter now: wrong-at-scale money figures, unbounded lists, missing timeouts/retry, uncached public data, and a health endpoint per app.

**Architecture:** owner-web stops adding up capped row sets in the browser and calls four new database functions (already applied by Cowork). Public customer data goes through cached Next.js route handlers. A small shared retry helper and per-app `/api/health` complete it.

**Tech Stack:** Next.js 16 (`--webpack`), supabase-js, `@fuelos/core`, `node --test`.

**Spec / source:** `docs/superpowers/audits/2026-12-18-scale-audit.md` (finding numbers `#n` below refer to it).

## Global Constraints

- Never edit `supabase/`; run no database commands. The only `supabase/` change is Task 8 committing Cowork's files as-is.
- Branch `perf/scale-fixes` from an up-to-date `main`; first commit = this plan + the audit report, unchanged. PR at the end; never merge, never push to `main`.
- No behaviour change visible to users except: correct totals on busy stations, and pages that recover from one transient failure.
- Every read keeps an `AbortSignal.timeout(...)`; never auto-retry a write (RPCs that change data, inserts, updates).
- Money stays BigInt cents via the existing `cents()`/`toCents()` helpers.
- Tests: each app's `npm test`, `npm test -w packages/core`, `npm run lint`, `npm run build`.

## New database functions (already live — do not create them)

All `SECURITY INVOKER` (RLS applies, same visibility as the table reads they replace), `authenticated` only.

| Function | Returns |
|---|---|
| `company_unpaid_lots(p_station uuid)` | rows `{ company_account_id, at, unpaid }` — exactly the unpaid lots of `fifoAging()` over **all** credit sales and payments, oldest first. Company balance = sum of its `unpaid`. |
| `station_customer_totals(p_station uuid, p_limit int default 200)` | rows `{ customer_id, full_name, phone, invoice_count, total }`, biggest total first (max 500). |
| `station_pump_sales(p_station uuid, p_from timestamptz, p_to timestamptz)` | rows `{ pump_number, liters, amount }` for non-voided sales in shifts opened in `[p_from, p_to)`. |
| `station_ledger_totals(p_station uuid, p_from_day date, p_end_day date)` | `{ accounts: [{ code, type, debit, credit }], shift_diff_entries: number }` — posted lines summed per account for those local days; `shift_diff_entries` = distinct shift entries touching 4200/5300. |

## Review Focus

- A company with more than 2000 credit sales: balance, remaining credit, overdue days and the aging buckets must equal what `company_balance()` / FIFO over all rows gives (no silent truncation).
- P&L and cash-difference cards on O6 must be identical to today's numbers on the demo station for the same period.
- A guest (signed out) must still see the price board, map and station pages when the cached route fails — fall back to the direct Supabase call.
- `/api/health` must never leak keys or row data, and must answer 503 (not hang) when Supabase is down.
- The retry helper must never wrap a write.

---

### Task 1: owner-web — company balances, aging and customers from the database (#3, #4, #5, #17, #18)

**Files:** Modify `apps/owner-web/lib/customers-data.ts`, `apps/owner-web/lib/reports-data.ts`; add tests next to existing `lib/*.test.ts`.

- [ ] `loadCustomers`: balances/overdue/util from `rpc("company_unpaid_lots", { p_station })` — group lots by company, `balanceCents` = sum, `overdueDays(lots)`, `remainingCents`/`utilPct` as today. Drivers and vehicles: `.in("company_account_id", companyIds)` (no cross-station reads). Transactions list (display only): last 200 credit sales of the station and last 200 payments of its companies, both `.order(..., { ascending: false })`. Individuals: `rpc("station_customer_totals", { p_station })` replaces the invoices/customers/sales triple read.
- [ ] `loadReports`: aging buckets from the same lots (`bucketOf(ageDays)`); remove the capped sales/payments reads.
- [ ] Extract the lot → company figures mapping into a pure function and unit-test it: two companies, lots summed per company, empty lots → balance 0 / overdue null, aging bucket boundaries 30/31/60/61.
- [ ] Commit `fix(owner-web): company balances and aging from the database, not capped rows`.

### Task 2: owner-web — reports P&L and per-pump from the database (#7, #30)

**Files:** Modify `apps/owner-web/lib/reports-data.ts` (+ test).

- [ ] Replace the `journal_entries` + `journal_lines .in(entry_id…)` read with two calls: `station_ledger_totals(station, fromDay, endDay)` and `station_ledger_totals(station, prevFromDay, prevEndDay)`. Build `pnl`/`prevPnl` from `accounts` (revenue code 4000 vs other revenue, expense 5000 vs other expense — same rules as `pnlOf` today); cash over/short from codes 4200/5300, inventory from 5400, `count` = `shift_diff_entries`.
- [ ] Replace shifts → shift_legs → sales(limit 5000) with `station_pump_sales(station, from, to)`.
- [ ] Pure function `pnlFromTotals(accounts)` with a unit test using the demo numbers (revenue, COGS, other expense, signs).
- [ ] Verify on the demo station: O6 numbers before/after identical for "month" (write both into the PR description).
- [ ] Commit `fix(owner-web): reports from ledger totals and pump sums in the database`.

### Task 3: owner-web + admin — bound the remaining lists (#6, #11, #14, #15, #20, #28, #29)

**Files:** `apps/owner-web/lib/journal-data.ts`, `expenses-data.ts`, `prices-data.ts`; `apps/admin/lib/dashboard-data.ts`, `support-data.ts`, `audit-data.ts`, `subscriptions-data.ts`.

- [ ] #6: fetch `journal_lines` only for the entries actually shown (`.in("entry_id", shownIds)`, shown ≤ 200).
- [ ] #14/#15: `fuel_deliveries` limited to the last 365 days, newest first, `.limit(500)`.
- [ ] Admin: where only a number is shown, use `select("id", { count: "exact", head: true })`; where rows are shown, `.order(...)` + `.limit(1000)` (support tickets 200). Member counts (#29): count per station with head-count queries only for the stations on screen, or keep the read with `.limit(5000)` and a comment — implementer's call, note it in the PR.
- [ ] Commit `perf: bound owner-web and admin lists`.

### Task 4: customer — cached public data (#2, #8, #9, #26)

**Files:** Create `apps/customer/app/api/public/stations/route.ts`, `.../prices/route.ts`, `.../ads/route.ts`; modify `lib/stations-data.ts`, `lib/prices-data.ts`, `lib/complaints-data.ts` (`loadStationOptions`), `lib/ads-data.ts`.

- [ ] Route handlers (GET, anon key, server-side supabase client): stations = `rpc("public_stations")`, prices = the same `public_station_prices` select as `loadPrices`, ads = `rpc("active_ads")`. `export const revalidate = 30` (ads 120). Response JSON only; `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`.
- [ ] Client loaders call the route first (10 s timeout); on any failure fall back to today's direct Supabase call. `loadStationDetail` stays direct (one station, small).
- [ ] `loadStationOptions` derives `{id, name}` from the stations route instead of reading every price row.
- [ ] Commit `perf(customer): cache public stations, prices and ads for 30 s`.

### Task 5: timeouts and one safe retry (#12, #13, #19, #22, #23, #24, #25, #27)

**Files:** Create `packages/core/src/retry.ts` (+ test), export from `index.ts`; modify the access/auth files named in the audit; add `error.tsx`.

- [ ] `withTimeout<T>(p: Promise<T>, ms: number): Promise<T>` (rejects `new Error("FUELOS_TIMEOUT")`) and `retryRead<T>(fn: () => Promise<T>, { retries = 1, delayMs = 2000 })` — retries only when the error is not a known `FUELOS_*` business error and not a 4xx. Tests: succeeds after one failure; does not retry `FUELOS_PERMISSION_DENIED`; gives up after `retries`.
- [ ] Timeouts: `auth.getSession()` wrapped in `withTimeout(…, 10_000)` in owner-web `office.ts`, customer `customer-access.ts`, admin `admin-access.ts`, worker `outbox.ts` (5 s); `accept_station_invites` 5 s; `disableCustomerPush` and `ensureCustomerRow` 8–10 s (`AbortSignal.timeout`).
- [ ] `retryRead` around the page loaders of owner-web dashboard and approvals, admin dashboard, customer home (reads only).
- [ ] owner-web dashboard: skip the on-focus reload when the last load is < 30 s old and the period is unchanged (#27).
- [ ] `error.tsx` at the `(app)` level in owner-web and the private layout in customer: Arabic message + retry button, reports to Sentry via `Sentry.captureException`.
- [ ] Commit `fix: timeouts on auth paths and one safe retry for page reads`.

### Task 6: `/api/health` in each app (item 13)

**Files:** Create `apps/{customer,owner-web,worker,admin}/app/api/health/route.ts`; shared check in `packages/core/src/health.ts` (+ test for the status logic).

- [ ] Checks (server-side, anon key, each with a 3 s timeout): `db` = `from("public_station_prices").select("station_id").limit(1)` with latency; `auth` = `GET ${SUPABASE_URL}/auth/v1/health` with `apikey`. Response `{ status: "ok"|"degraded"|"down", checks, app, ts }`; 200 for ok/degraded, 503 for down; `Cache-Control: no-store`; no keys, no row data.
- [ ] Unit test for `statusOf(checks)`: all ok → ok; auth fails → degraded; db fails → down.
- [ ] Worker service worker must not cache `/api/health` (NetworkOnly like `/sentry-tunnel`).
- [ ] Commit `feat: /api/health in the four apps`.

### Task 7: worker — no empty sync ticks (#21)

**Files:** `apps/worker/app/sync-runner.tsx` (+ test if logic is extracted).

- [ ] Skip the 30 s timer tick when the outbox has no unsent rows; keep the online/focus/visibility triggers.
- [ ] Commit `perf(worker): skip idle sync ticks`.

### Task 8: verify and open the PR

- [ ] Commit, unchanged, Cowork's files in the working tree: `supabase/migrations/20261218101426_owner_report_aggregates.sql`, `supabase/migrations/20261218130000_cleanup_cron_history.sql`, `supabase/functions/push-dispatch/index.ts` — message `chore(db): scale migrations and push batching (already applied)`.
- [ ] All tests, lint, build green; one fresh reviewer over the whole branch.
- [ ] Push `perf/scale-fixes`, open PR «تحسينات التحمّل: أرقام صحيحة، قوائم محدودة، تخزين مؤقت، فحص الخادم», list the four preview `/api/health` links and the O5/O6 before/after numbers. Do not merge.

**Deferred (not in this plan):** #10 dashboard consolidation, #16 complaint-detail waterfall, load test (item 15) — planned separately.
