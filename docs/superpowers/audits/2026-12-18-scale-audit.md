# FuelOS Scale Audit — 2026-12-18

**Scope:** app code only (apps/customer, apps/owner-web, apps/worker, apps/admin, packages/core, packages/ui).
**DB side already done by Cowork:** indexes, RLS auth.uid() initplan fix, cron cleanup.
**Method:** 4 parallel agents covering data-fetching, resilience, caching & connections, health & first failure.

---

## All findings ranked by severity

| # | App | File:line | Issue | Severity | Fix | Effort |
|---|-----|-----------|-------|----------|-----|--------|
| 1 | worker (Edge Fn) | `supabase/functions/push-dispatch/index.ts:78` | **push-dispatch promo fan-out — no limit, Promise.all unbounded.** Fetches ALL `customer_push_subscriptions` then fires every push in parallel. 1000 subscribers = 1000 concurrent web-push HTTP calls from one Edge Function invocation → OOM / 150 s CPU timeout. | **CRITICAL** | Add `.limit(500)` guard; switch to batched sends (100 at a time) or pg_net fan-out. | M |
| 2 | customer | `lib/prices-data.ts:12` | `public_station_prices` has no `.limit()` on the guest price board (C1). 10 000 stations × 5 products = 50 000 rows returned on every anonymous page load, with no caching. | HIGH | Add ISR `revalidate: 60` server-side; add `.limit(500)` as a safety cap; long-term add region filtering. | M |
| 3 | owner-web | `lib/customers-data.ts:30` | `company_drivers` fetched with no `station_id` filter and no `.limit()`. Returns drivers from every company on the platform; RLS is the only gate. | HIGH | Add `.eq("station_id", stationId)` or join through `company_accounts`; add `.limit(500)`. | S |
| 4 | owner-web | `lib/customers-data.ts:31` | `vehicles` fetched with no `station_id` filter (only `not company_account_id is null`). Same cross-platform exposure as #3. | HIGH | Filter through `company_account_id IN (select id from company_accounts where station_id = ?)`; or add `station_id` to vehicles. | S |
| 5 | owner-web | `lib/customers-data.ts:33` | `company_payments` — `.limit(2000)` but **no `station_id` filter**. All payments for all stations returned and filtered client-side. | HIGH | Add `.eq("station_id", stationId)`. | S |
| 6 | owner-web | `lib/journal-data.ts:57` | `journal_lines` — no `.limit()`. Fetches ALL journal lines for the station at once, then joins client-side. Two years of double-entry history = 50 000+ lines in one response. | HIGH | Paginate entries (already done at ENTRIES_MAX=200), then fetch lines only for visible entry_ids via `.in("entry_id", visibleEntryIds)`. | M |
| 7 | owner-web | `lib/reports-data.ts:84` | `journal_lines` — no `.limit()` for lines of a period. Same unbounded growth as #6. | HIGH | Fetch lines only for the entry_ids returned by the period query. | M |
| 8 | customer | `lib/stations-data.ts:11` + 4 pages | `loadStations()` calls `public_stations()` RPC on **every page mount** — home, map, station-detail, rewards all fire independently with no shared cache. Fan-out grows with every concurrent visitor. | HIGH | Module-level in-memory cache with 60 s TTL in `stations-data.ts`: `let cache: { data; expiresAt: number } \| undefined`. | S |
| 9 | customer | `lib/complaints-data.ts:55` | `public_station_prices` with no `station_id` filter and no `.limit()`. Fetches all stations just to populate a station-picker dropdown. | HIGH | Replace with a small `station_names` RPC returning only `(id, name)` for active stations, with `.limit(200)`. | S |
| 10 | owner-web | `app/(app)/dashboard/page.tsx:34` | Dashboard fires **9 parallel DB queries** on every page load (and on every tab-focus). At 20 simultaneous owners this saturates Supabase Free's pgBouncer pool (~15 connections). | HIGH | Consolidate into one `dashboard_data()` RPC server-side; or cache reference data (members, products, tanks) with `revalidate: 30`. | M |
| 11 | admin | `lib/dashboard-data.ts:31,32,36` | 5 unbounded table scans in parallel: `stations`, `station_members`, `subscriptions`, `support_tickets`, `devices` — all without `.limit()`. At 1000 stations each is a full table scan. | HIGH | Add `.limit()` to each; long-term replace with an `admin_dashboard_summary` RPC. | M |
| 12 | owner-web, customer, admin | `owner-web/lib/office.ts:34`, `customer/lib/customer-access.ts:24–33`, `admin/lib/admin-access.ts:17–19` | **Auth/access functions have no timeout.** `auth.getSession()` and the subsequent `.select()` carry no `AbortSignal`. A stalled Supabase connection shows the loading spinner indefinitely. | MEDIUM | Add `AbortSignal.timeout(10_000)` to every `.select()` inside these functions; wrap `auth.getSession()` in a `Promise.race` with a 10 s rejection. | S |
| 13 | owner-web | `owner-web/lib/office.ts:29` | `accept_station_invites` RPC at every login has no timeout. A slow Supabase delays the entire layout mount. | MEDIUM | Add `.abortSignal(AbortSignal.timeout(5_000))`; existing `catch` already absorbs. | XS |
| 14 | owner-web | `lib/expenses-data.ts:45` | `fuel_deliveries` — no time bound, no `.limit()`. Fetches every delivery ever for the station to compute average cost. | MEDIUM | Add `.gte("received_at", sixMonthsAgo)` or move average-cost calculation into a DB function. | S |
| 15 | owner-web | `lib/prices-data.ts:54` | `fuel_deliveries` — `.limit(1000)` but no time bound. Grows without limit on a busy station. | MEDIUM | Add `gte("received_at", twoYearsAgo)` or compute cost-basis in an RPC. | S |
| 16 | owner-web | `lib/complaints-data.ts:100–104` | **3-hop sequential waterfall** in complaint detail: nozzle_id → tank_id → product_id — 3 separate awaited calls, 3× round-trip latency. | MEDIUM | Add `nozzle_id, tank_id, product_id, product_name` to the `sales` row already fetched above, or use a `complaint_detail(p_complaint)` RPC. | S |
| 17 | owner-web | `lib/customers-data.ts:32,61` | `sales` and `invoices` with `.limit(2000)` and no time bound. A station doing 100 sales/day hits the cap in 20 days, **silently truncating balance calculations**. | MEDIUM | Paginate with "last N days" or move balance/aging aggregation into an RPC. | M |
| 18 | owner-web | `lib/reports-data.ts:75,76` | `sales` and `company_payments` — `.limit(2000)` with no time bound. Same silent-truncation risk on period reports. | MEDIUM | Scope both queries to the existing `from`/`to` period already computed above. | S |
| 19 | all four | every `useEffect` data-fetch | **No automatic retry on transient 5xx.** Users must click retry manually. At 100x load, Supabase free-plan pooler returns transient 5xx more frequently. | MEDIUM | For critical reads (dashboard, approvals), add one automatic retry after 2 s before showing the error banner. Do NOT auto-retry mutations. | M |
| 20 | admin | `lib/support-data.ts:21` | `support_tickets` — no `.limit()`. Returns every non-resolved ticket ever across all stations. | MEDIUM | Add `.limit(200)` and paginate, or filter to recent (last 90 days) + all past_due. | S |
| 21 | worker | `app/sync-runner.tsx:7` | **SyncRunner polls every 30 s unconditionally**, even when the outbox is empty. Thousands of open attendant sessions create steady background load. | LOW | Skip the 30 s tick when `outboxSnapshot.unsent === 0`; keep the event-driven triggers. | S |
| 22 | customer | `lib/push-subscription.ts:60` | `disableCustomerPush` unsubscribe RPC has no timeout (subscribe path has 8 s — inconsistency). | LOW | Add `.abortSignal(AbortSignal.timeout(8_000))` matching the subscribe path. | XS |
| 23 | customer | `lib/customer-access.ts:40` | `ensureCustomerRow` insert (select + conditional insert) has no timeout. A hang silently delays the name screen on first sign-in. | LOW | Add `AbortSignal.timeout(10_000)` to both calls. | XS |
| 24 | all four | `*/app/global-error.tsx` only | **No per-route error boundaries.** An unhandled RSC throw in any Server Component replaces the entire page. Data-fetch paths already catch inline, so the gap is RSC-level. | LOW | Add `error.tsx` at the `(app)` and `(private)` layout levels in owner-web and customer. | S |
| 25 | worker | `lib/outbox.ts:68` | Outbox `auth.getSession()` has no timeout. Rarely hits the network (session is cached), but a cold device cache-miss could silently stall the outbox. | LOW | Wrap in `Promise.race` with a 5 s timeout; existing `if (!userId) return` handles gracefully. | XS |
| 26 | customer | `lib/ads-data.ts:18` + 2 components | `loadActiveAds()` called independently by `AdBanner` and `/ads` page with no shared cache. Ad content changes in hours–days. | LOW | Module-level cache, TTL 120 s — same pattern as stations cache. | S |
| 27 | owner-web | `app/(app)/dashboard/page.tsx:34` | `loadDashboard()` re-fires on every `onFocus` event with no debounce or in-flight deduplication. | LOW | Store `{period, data, fetchedAt}`; skip fetch when `Date.now() - fetchedAt < 30_000` and period unchanged. | S |
| 28 | admin | `lib/audit-data.ts:28` | `stations` — no `.limit()`. Used to build an ID→name map for the audit log. | LOW | Add `.limit(500)`; cache in module scope (station names rarely change). | S |
| 29 | admin | `lib/subscriptions-data.ts:34` | `station_members` — no `.limit()`. Fetches all active members across all stations to count per-station members. | LOW | Move member count to a view or add a `member_count` column updated by trigger. | M |
| 30 | owner-web | `lib/reports-data.ts:91` | `sales` within shift_ids — `.limit(5000)`. A single period with hundreds of shifts could exceed this. | LOW | Move pump-sales aggregation into an RPC. | M |

---

## What breaks first at 100x load

Baseline: today ≈ 1 demo station. "100x" ≈ 100 active stations, 5 attendants + a handful of customers each.

| Rank | What breaks | Specific limit / bottleneck | Estimated trigger | Mitigation | Effort |
|------|------------|----------------------------|-------------------|------------|--------|
| **1** | **push-dispatch promo fan-out** | Edge Function OOM / 150 s CPU timeout | ~200 subscribed customers at promo time | Batch sends 100 at a time; add `.limit(500)` | M |
| **2** | **Supabase Free — 500k Edge Function invocations/month** | `attendant-pin-login` ×2 per login; `push-dispatch` on every complaint + promo | ~50 stations with active promo use | Batch promos; debounce complaint notifications per station | S |
| **3** | **owner-web O1 dashboard — 9 parallel queries** | Saturates pgBouncer free-plan pool (~15 connections) at ~20 simultaneous owners | ~20 stations | Consolidate into one `dashboard_data()` RPC | M |
| **4** | **Supabase Free — 1 GB bandwidth** | `public_stations()` + `public_station_prices` hit DB on every anonymous visitor; meter photos served from Storage directly | ~500 unique customers/day refreshing repeatedly | ISR `revalidate: 30` route handler for public data; CDN for photos | M |
| **5** | **Admin dashboard — unbounded table scans** | 5 full scans with no `.limit()` | ~200 stations | Add `.limit()` guards; aggregate server-side | M |
| **6** | **Supabase Free — 50k monthly active users** | Auth counts every sign-in; 100 stations × attendants + customers approaches limit | ~500 real customer signups | Monitor MAU; plan Pro upgrade before 40k | S |
| **7** | **Worker outbox — FIFO stall** | A `failed_permanent` row blocks the whole station's queue | Any `failed_permanent` row on a flaky connection | Add owner-web alert when a device has a stalled outbox row | S |
| **8** | **Supabase Free — 500 MB DB storage** | `sales` + `journal_lines` grow ~1.8 GB/year at 100 stations | ~500 stations × 1 year | Archive closed-period data; plan Pro ($25/mo, 8 GB) | L |
| **9** | **customer `loadStations()` — no server-side cache** | Every customer opening the app fires a fresh DB round-trip | ~100 customers online simultaneously | 30 s ISR route handler | S |
| **10** | **Sentry event quotas** (free tier: ~5k errors/month/project) | A bad deploy exhausts quota in minutes | Any widespread error event | Configure Sentry rate limits; `tracesSampleRate: 0.1` already set | S |
| **11** | **GitHub Actions backup** | `supabase db dump` may timeout at 500 MB | ~year 2 at current growth | Increase workflow timeout to 60 min; consider incremental backup | S |
| **12** | **Leaflet map** | ~150 KB gz adds bandwidth, not correctness | Never a blocker | Already lazy-loaded via `dynamic({ ssr: false })` — OK | — |

---

## /api/health — recommendations per app

No `/api/health` route exists in any app today. Recommended checks:

| App | Checks | Priority |
|-----|--------|----------|
| **customer** | 1. `SELECT 1` via `supabase().from('stations').select('id').limit(1)` ≤ 500 ms. 2. Auth reachable (`${SUPABASE_URL}/auth/v1/health`). 3. PostHog `/ingest/__health` (non-blocking). | High |
| **owner-web** | 1. DB check. 2. Auth check. 3. Supabase Storage HEAD on meter-photos bucket. 4. `owner_push_subscriptions` count ≥ 0. | High |
| **worker** | 1. DB check. 2. Auth check. 3. `attendant-pin-login` liveness: POST with wrong payload → expect FUELOS_* 400/401, not 5xx. | High |
| **admin** | 1. DB check. 2. Auth check. 3. `onboard-station` Edge Function liveness. 4. `is_platform_staff()` RPC returns without error. | Medium |

**Recommended response shape** (all apps):
```json
{
  "status": "ok" | "degraded" | "down",
  "checks": {
    "db":      { "ok": true, "latencyMs": 42 },
    "auth":    { "ok": true },
    "edgeFn":  { "ok": true },
    "storage": { "ok": true }
  },
  "ts": "2026-12-18T10:00:00.000Z"
}
```
Return HTTP 200 when `ok`, 503 when `down`, 200 + `"degraded"` for partial failures.

---

## Not a problem at current size

- **No realtime subscriptions** — zero `postgres_changes` or `.subscribe()` calls anywhere; no unfiltered channels to worry about at scale.
- **No `select('*')`** — every `select()` names explicit columns throughout all four apps.
- **No N+1 in loops** — no `.from().select()` inside `.map()` or `forEach`; the complaint-detail waterfall (3 hops) fires once per detail open, not per list row.
- **Worker queries are minimal and bounded** — `reference.ts` fetches small, single-station data with 15 s timeouts; outbox RPCs are single-row; no lists at all.
- **Worker outbox is well-designed** — timeouts, exponential backoff, UUID idempotency, FIFO, backpressure (`assertRoom()`), recovery triggers, user feedback via `SyncIndicator`. No significant gaps.
- **supabase-js singletons correct** — `??=` lazy pattern used in every app; one client per browser tab; connection pooler handles everything behind it.
- **No direct Postgres connections** — no `pg`, `postgres.js`, `DATABASE_URL`, or `DIRECT_URL` anywhere; all queries go through PostgREST → pgBouncer.
- **No `force-dynamic` overrides** — no ISR pages accidentally opted out.
- **Leaflet correctly lazy-loaded** — `dynamic({ ssr: false })`; not in any other page's bundle.
- **Inline SVG chart in owner-web dashboard** — no chart library overhead.
- **Worker IndexedDB cache is exemplary** — reference data (prices, pump board) persisted to IndexedDB immediately; subsequent loads use cache when offline. Gold-standard pattern.
- **PostHog and Sentry calls are fire-and-forget** — never awaited in a request path; no blocking.
- **Most owner-web list pages are well-scoped** — shifts, approval_requests, expenses, tank_measurements, inventory_movements all carry `.limit()` ≤ 200 scoped to `station_id`.
- **Pagination on shift list** — `recent-shifts-data.ts` uses `.range(offset, offset + pageSize)` correctly.
- **Customer invoices are month-scoped** — `invoices-data.ts:29` filters by `gte(monthStart)` + `lt(monthEnd)`; bounded at any volume.
- **All data-lib files use `AbortSignal.timeout`** — 15–30 s timeouts throughout owner-web, admin, customer; network hangs do not lock the UI.

---

## Top 3 actions before scaling

1. **Fix `push-dispatch` fan-out** *(critical, effort M)*: add `.limit(500)` and batch sends 100 at a time — prevents OOM/timeout at the most visible moment (promo launch).
2. **Consolidate owner-web dashboard into one server-side RPC** *(high, effort M)*: reduces 9 DB round-trips to 1 — the single biggest connection-pool pressure point.
3. **Cache `public_stations()` and `public_station_prices`** *(high, effort M)*: 30 s ISR route handler — eliminates the most common unauthenticated DB load.
