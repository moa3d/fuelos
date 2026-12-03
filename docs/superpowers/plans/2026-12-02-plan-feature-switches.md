# USD Plans and Per-Station Feature Switches Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Platform admins switch owner-dashboard sections on and off per station from the admin app, plans are priced in USD, and every locked section shows the lock message in the owner app.

**Architecture:** Cowork builds and deploys the database side first (currency columns, a switch table, `station_has_feature`, gated RPCs and policies, admin RPCs, Edge Function reason code) and locks the interfaces below. Claude Code then builds the four apps against those interfaces: shared pure helpers in `packages/core`, then admin, owner-web and worker. The database refuses locked sections; the apps only draw the locks and the switches.

**Tech Stack:** Next.js 16 / React 19 / TypeScript, Tailwind, Supabase (RPCs, RLS), `node --test` for pure helpers, npm workspaces.

**Spec:** `docs/superpowers/specs/2026-12-02-plan-feature-switches-design.md`

## Cowork prerequisites (not Claude Code tasks)

Claude Code never edits `supabase/`. Before Task 1 starts, Cowork has applied and tested, against the live project, everything below. If anything here differs from what is deployed, Cowork updates this table and tells the owner.

| Piece | Exact interface |
|---|---|
| Section keys | station: `publish`, `offers`, `sales`, `inventory`, `debts`, `accounting`, `reports`, `loyalty`; organization: `multi_station`. `debts`, `accounting`, `reports` require `sales`. |
| Plans | `plans.currency text not null default 'USD'`, `plans.is_active boolean`; new rows `free` 0, `operate` 35, `complete` 60 (placeholders); `plans.features` = suggested sections only. |
| Money columns | `subscription_payments.currency`, `mrr_snapshots.currency` (`SYP` for the 3 + 3 existing rows, `USD` after). |
| `my_station_features(p_station uuid) returns text[]` | Any station member. Section keys switched on for that station, plus `multi_station` when the organization has it. |
| `admin_station_features(p_station uuid) returns jsonb` | Platform staff. `{"features": text[], "suggested": text[], "plan": {"id","code","name","price": "35","currency": "USD"} \| null}`; `features` includes `multi_station`. |
| `admin_set_station_features(p_station uuid, p_features text[]) returns text[]` | Platform admin only. Replaces the station-level set, returns the saved set. |
| `admin_set_multi_station(p_station uuid, p_enabled boolean) returns boolean` | Platform admin only; acts on that station's organization. |
| `admin_set_plan_price(p_plan uuid, p_price numeric) returns void` | Platform admin only. |
| `record_subscription_payment(p_subscription, p_amount, p_method, p_note, p_renews_at)` | Signature unchanged (5 arguments). The payment row takes the currency of the subscription's plan; there is no currency argument. |
| Errors (`message`, `errcode`) | `FUELOS_FEATURE_DISABLED` `P0001` (detail = section key); `FUELOS_FEATURE_DEPENDENCY` `P0001` (detail = comma list of dependents); `FUELOS_PERMISSION_DENIED` `42501`. |
| Edge Function `attendant-pin-login` (v7) | Action `roster` answers `{ station, members, sales_enabled }`. With `sales` on, `members` lists every PIN-enabled worker and `sales_enabled` is `true`. With `sales` off, `members` lists **only the workers who have an open (or reopened) shift** at that station and `sales_enabled` is `false`; the app shows the PIN list with a note that only closing the open shift is possible. If nobody has an open shift the answer is `{ "error": { "code": "FUELOS_SALES_NOT_ENABLED" } }` (HTTP 403). Action `login` with `sales` off accepts only a listed worker and answers `FUELOS_SALES_NOT_ENABLED` (403) for anyone else. `device_roster` (RPC, service role only) returns the same shape (`ok`, `station`, `members`, `sales_enabled`, or `{ok:false, code}`). |

Price publishing is available when `publish` **or** `sales` is on (`publish_price`, and so the owner's `/prices` page); the `reports` section has no database object (it is enforced only by the apps, plus the rule that it requires `sales`); `dashboard_summary` returns no sales or finance figures when their sections are locked; only active plans (`plans.is_active`) are offered when changing a plan.

Reads of a locked section through RLS return empty rows, not an error; only RPCs raise `FUELOS_FEATURE_DISABLED`. So owner-web must decide "locked" from `my_station_features` before drawing a page.

## Global Constraints

- UI Arabic, RTL, Latin digits, no raw error codes shown; one lock message everywhere: «هذا القسم غير مفعّل لمحطتك، تواصل مع FuelOS لتفعيله»
- Money is BigInt cents / numeric strings, never floats; never sum amounts of different currencies.
- Pure helpers have no runtime imports beyond `.ts` siblings (type-only `import type` from `@fuelos/core` is fine) so `node --test` runs them; data modules hold the Supabase calls and may import `@fuelos/core` (existing `*-rules.ts` / `*-data.ts` convention).
- Do not touch `supabase/`; do not read or write `.env*`; no merge to `main` without the owner's explicit approval after testing a preview.
- Existing patterns: UI from `@fuelos/ui`, state banners via `AlertBanner`, errors via `errorMessage(code)` from `@fuelos/core`.

## Review Focus

- Owner opens a locked route by URL or bookmark (`/ledger` with accounting off): sees the lock page, never an empty ledger. (Task 4)
- An owner with two stations switches station: the previous station's switches must not apply; show the skeleton until the new set is loaded. (Task 4)
- The switches request fails (offline): show an error with retry, never a false lock page and never a false "open". (Task 4)
- Admin turns Sales off while debts/accounting/reports are on: the dialog lists them and the saved set stays consistent; the server's refusal message is mapped. (Tasks 1, 3)
- Old Syrian-pound MRR months next to USD months: never added together. (Task 2)

---

### Task 1: Shared helpers in `packages/core`

**Files:**
- Create: `packages/core/src/sections.ts`, `packages/core/src/sections.test.ts`, `packages/core/src/currency.ts`, `packages/core/src/currency.test.ts`, `packages/core/src/errors.test.ts`
- Modify: `packages/core/src/errors.ts` (add three codes), `packages/core/src/index.ts` (export everything new)

**Interfaces:**
- Consumes: nothing.
- Produces (all exported from `@fuelos/core`):

```ts
export const STATION_SECTIONS = ["publish","offers","sales","inventory","debts","accounting","reports","loyalty"] as const;
export type StationSection = (typeof STATION_SECTIONS)[number];
export type SectionKey = StationSection | "multi_station";
export const SECTION_LABEL: Record<SectionKey, string>; // Arabic labels, same words as the owner nav
export const SALES_DEPENDENTS: readonly StationSection[]; // ["debts","accounting","reports"]
export function normalizeSections(input: readonly string[]): StationSection[]; // known keys only, STATION_SECTIONS order, no duplicates
export function dependentsOn(sections: readonly StationSection[]): StationSection[]; // SALES_DEPENDENTS present in the set
export function canEnable(sections: readonly StationSection[], key: StationSection): boolean; // false for a dependent while "sales" is absent
export function applyToggle(sections: readonly StationSection[], key: StationSection, on: boolean): StationSection[]; // off "sales" also drops its dependents; on for a blocked dependent returns the set unchanged
export function currencyLabel(code: string): string; // "USD" -> "$", "SYP" -> "ل.س", otherwise the code itself
export const FEATURE_DISABLED_MESSAGE: string; // «هذا القسم غير مفعّل لمحطتك، تواصل مع FuelOS لتفعيله»
```

- [ ] **Step 1: Write the failing tests**

`sections.test.ts`: `normalizeSections(["loyalty","sales","bogus","sales"])` deep-equals `["sales","loyalty"]`; `canEnable(["publish"], "accounting") === false`; `canEnable(["sales"], "accounting") === true`; `canEnable([], "publish") === true`; `applyToggle(["sales","debts","reports"], "sales", false)` deep-equals `[]`; `applyToggle(["publish"], "debts", true)` deep-equals `["publish"]`; `applyToggle(["sales"], "debts", true)` deep-equals `["sales","debts"]`; `dependentsOn(["sales","debts"])` deep-equals `["debts"]`.
`currency.test.ts`: `currencyLabel("USD") === "$"`, `currencyLabel("SYP") === "ل.س"`, `currencyLabel("EUR") === "EUR"`.
`errors.test.ts`: `errorMessage("FUELOS_FEATURE_DISABLED") === FEATURE_DISABLED_MESSAGE`; `errorMessage("FUELOS_FEATURE_DEPENDENCY")` is not `FALLBACK_MESSAGE`; `loginErrorMessage("FUELOS_SALES_NOT_ENABLED")` is not `LOGIN_UNAVAILABLE_MESSAGE` and `isKnownError("FUELOS_SALES_NOT_ENABLED")` is true.

- [ ] **Step 2: Run to verify failure** — `npm test -w packages/core` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the signatures above in the new files; add to `errors.ts`: `FUELOS_FEATURE_DISABLED` → `FEATURE_DISABLED_MESSAGE`; `FUELOS_FEATURE_DEPENDENCY` → «فعّل المبيعات أولاً — الديون والمحاسبة والتقارير تعتمد عليها»; `FUELOS_SALES_NOT_ENABLED` → «العمل على المضخات غير مفعّل لمحطتك — اطلب من صاحب المحطة التواصل مع FuelOS». Export all from `index.ts`.
- [ ] **Step 4: Run to verify pass** — `npm test -w packages/core` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add packages/core && git commit -m "feat(core): section helpers, currency label, feature error messages"`

---

### Task 2: Admin — USD plans, per-currency money, plan price edit

**Files:**
- Modify: `apps/admin/lib/dashboard-rules.ts`, `apps/admin/lib/dashboard-data.ts`, `apps/admin/lib/subscriptions-data.ts`, `apps/admin/lib/subscriptions-rules.ts`, `apps/admin/app/(app)/subscriptions/page.tsx`, `apps/admin/app/(app)/dashboard/page.tsx`
- Test: `apps/admin/lib/dashboard-rules.test.ts`, `apps/admin/lib/subscriptions-rules.test.ts`

**Interfaces:**
- Consumes: Cowork's `plans.currency`, `mrr_snapshots.currency`, `subscription_payments.currency`, `record_subscription_payment` (unchanged signature), `admin_set_plan_price`; `currencyLabel`, `SECTION_LABEL` from Task 1.
- Produces: `SubForMrr` gains `currency: string`; `export function mrrByCurrency(subs: SubForMrr[]): Record<string, bigint>` (replaces `mrrCents`); `PlanUsage.currency: string`; `Payment.currency: string`; `MrrMonth = { month: string; currency: string; amountCents: bigint }`; `export async function setPlanPrice(planId: string, price: string): Promise<Outcome>`.

- [ ] **Step 1: Write the failing tests** in `dashboard-rules.test.ts`: `mrrByCurrency` over `[{status:"active",planMonthlyPriceCents:3500n,perStation:false,stationCount:1,currency:"USD"},{status:"active",planMonthlyPriceCents:30000000n,perStation:false,stationCount:1,currency:"SYP"},{status:"trial",planMonthlyPriceCents:6000n,perStation:false,stationCount:1,currency:"USD"}]` deep-equals `{USD:3500n,SYP:30000000n}`; a per-station active plan of 4000n USD over 3 stations gives `{USD:12000n}`. Remove `FEATURE_LABEL` and `featureChecklist` from `subscriptions-rules.ts` together with their tests in `subscriptions-rules.test.ts` (the plan's `features` are now only suggested sections, shown through `normalizeSections` from `@fuelos/core` in `subscriptions-data.ts`, not in a pure helper).
- [ ] **Step 2: Run to verify failure** — `npm test -w apps/admin` — Expected: FAIL.
- [ ] **Step 3: Implement** the rules changes above, then the data layer: select `currency` on plans, payments and snapshots; `recordPayment` is unchanged (the database takes the plan's currency); the plan list and plan changer show only plans with `is_active`; `setPlanPrice` calls `admin_set_plan_price`. Pages: every money figure uses `formatMoney(amount, currencyLabel(currency))`; the MRR KPI shows one figure per currency (USD first, SYP only if non-zero); the trend lists months per currency with its label and never adds across currencies; the plan card shows the plan's `features` (normalized) as «الأقسام المقترحة» and, for platform admins only, an inline price edit saving through `setPlanPrice` (error text via `errorMessage`).
- [ ] **Step 4: Run to verify pass** — `npm test -w apps/admin && npm run lint -w apps/admin` — Expected: PASS, no lint errors.
- [ ] **Step 5: Commit** — `git add apps/admin && git commit -m "feat(admin): USD plans, per-currency MRR and payments, plan price edit"`

---

### Task 3: Admin — sections block on the station page

**Files:**
- Create: `apps/admin/lib/sections-data.ts`, `apps/admin/lib/sections-rules.ts`, `apps/admin/app/(app)/stations/[id]/sections-card.tsx`
- Modify: `apps/admin/app/(app)/stations/[id]/page.tsx` (render `<SectionsCard stationId={params.id} />` below the header)
- Test: `apps/admin/lib/sections-rules.test.ts`

**Interfaces:**
- Consumes: Cowork's `admin_station_features`, `admin_set_station_features`, `admin_set_multi_station`; `isPlatformAdmin()` from `subscriptions-data.ts`; `STATION_SECTIONS`, `SECTION_LABEL`, `applyToggle`, `canEnable`, `dependentsOn`, `normalizeSections`, `errorMessage` from `@fuelos/core`.
- Produces:

```ts
// sections-rules.ts (pure)
export function describeChange(before: readonly StationSection[], after: readonly StationSection[]): { turnedOn: StationSection[]; turnedOff: StationSection[] };
// sections-data.ts
export type StationSectionsData = { sections: StationSection[]; multiStation: boolean; suggested: StationSection[]; plan: { name: string; price: string; currency: string } | null };
export async function loadStationSections(stationId: string): Promise<StationSectionsData>;
export async function saveStationSections(stationId: string, sections: StationSection[]): Promise<Outcome>;
export async function saveMultiStation(stationId: string, enabled: boolean): Promise<Outcome>;
```

- [ ] **Step 1: Write the failing test** `sections-rules.test.ts`: `describeChange(["sales","debts"], ["sales","publish"])` deep-equals `{ turnedOn: ["publish"], turnedOff: ["debts"] }`; identical sets give two empty arrays.
- [ ] **Step 2: Run to verify failure** — `npm test -w apps/admin` — Expected: FAIL.
- [ ] **Step 3: Implement** `describeChange` and the data functions (`Outcome` and error mapping follow `subscriptions-data.ts`). `SectionsCard`: a «الأقسام» card with the plan name and price (`currencyLabel`) beside eight switches and a separate «عدة محطات» switch; a dependent's switch is disabled with the hint «يتطلب تفعيل المبيعات» while `canEnable` is false; turning Sales off while `dependentsOn(...)` is non-empty asks to confirm and lists them; a «تطبيق أقسام الباقة» button ticks `suggested` without saving; Save asks for confirmation naming `describeChange` results and stating that switching off never deletes data; read-only with an explanatory note when `isPlatformAdmin()` is false; all six states (loading, error with retry, saving, saved, refused) drawn.
- [ ] **Step 4: Run to verify pass** — `npm test -w apps/admin && npm run lint -w apps/admin` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add apps/admin && git commit -m "feat(admin): per-station section switches"`

---

### Task 4: Owner-web — locks, route guard, settings tabs

**Files:**
- Create: `apps/owner-web/lib/features-rules.ts`, `apps/owner-web/lib/features-data.ts`, `apps/owner-web/components/LockedSection.tsx`
- Modify: `apps/owner-web/app/(app)/office-context.tsx`, `apps/owner-web/app/(app)/layout.tsx`, `apps/owner-web/app/(app)/settings/page.tsx` and its tabs (`promos-tab.tsx` and the devices and rewards-settings tabs), `apps/owner-web/app/(app)/dashboard/station-status-card.tsx`
- Test: `apps/owner-web/lib/features-rules.test.ts`

**Interfaces:**
- Consumes: `my_station_features`; `SectionKey`, `FEATURE_DISABLED_MESSAGE` from `@fuelos/core`.
- Produces:

```ts
// features-rules.ts (pure)
export type FeatureState =
  | { stationId: string; status: "ready"; features: ReadonlySet<SectionKey> }
  | { stationId: string; status: "error" }
  | null;
export type Gate = "open" | "locked" | "loading" | "error";
export function sectionForPath(pathname: string): SectionKey | SectionKey[] | null; // an array means "any of these"
export function featureGate(state: FeatureState, stationId: string, section: SectionKey | SectionKey[] | null): Gate;
// features-data.ts
export async function loadMyFeatures(stationId: string): Promise<Set<SectionKey>>; // throws on failure
// office-context.tsx: OfficeContextValue gains
//   hasSection: (key: SectionKey) => boolean; // false while loading or on error
//   featuresGate: (section: SectionKey | SectionKey[] | null) => Gate;
```

- [ ] **Step 1: Write the failing tests** in `features-rules.test.ts`. `sectionForPath`: `/sales` and `/sales/abc` → `"sales"`; `/approvals` → `"sales"`; `/tanks` → `"inventory"`; `/prices` → `["publish", "sales"]` (open when either is on); `/ledger` and `/expenses` → `"accounting"`; `/customers` → `"debts"`; `/reports` → `"reports"`; `/dashboard`, `/complaints`, `/settings` → `null`; `/salesforce` → `null` (match whole segments only). `featureGate`: with state `ready` for `"s1"` and features `{publish}`: `("s1","sales")` → `"locked"`, `("s1","publish")` → `"open"`, `("s1", null)` → `"open"`; `("s1", ["publish","sales"])` → `"open"` and `("s1", ["sales","inventory"])` → `"locked"`; state for `"s1"` asked about `"s2"` → `"loading"`; `null` state with a section → `"loading"` and with `null` section → `"open"`; `error` state with a section → `"error"`.
- [ ] **Step 2: Run to verify failure** — `npm test -w apps/owner-web` — Expected: FAIL.
- [ ] **Step 3: Implement** `features-rules.ts` and `features-data.ts`; in `layout.tsx` load features whenever `stationId` changes and on window focus (state keyed by `stationId`, never reused across stations), expose `hasSection` and `featuresGate` through `OfficeContext`, and render by `featureGate(state, stationId, sectionForPath(pathname))`: `locked` → `<LockedSection />` in place of `children`, `loading` → the existing skeleton, `error` → `AlertBanner` «تعذّر التحقق من أقسام محطتك» with a retry button. In the nav, every item stays a link; a locked item shows a lock icon and `aria-label` «غير مفعّل». `LockedSection.tsx` renders an `AlertBanner` or card with `FEATURE_DISABLED_MESSAGE`, no action. In settings, wrap the offers tab (`offers`), the devices tab (`sales`) and the rewards tab (`loyalty`) in the same gate; in `station-status-card.tsx` show the compact lock when `publish` is off. Hide or gate any «إضافة محطة» action with `hasSection("multi_station")` (search the app for `create_station`; if unused, skip).
- [ ] **Step 4: Run to verify pass** — `npm test -w apps/owner-web && npm run lint -w apps/owner-web && npm run build -w apps/owner-web` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add apps/owner-web && git commit -m "feat(owner): locked sections with route guard"`

---

### Task 5: Worker — "sales not enabled" path

**Files:**
- Modify: the worker login screen that renders `fetchRoster` / `pinLogin` errors (start from `apps/worker/app/page.tsx` and `apps/worker/lib/pin-login.ts`); the outbox error classification (search `apps/worker` for `FUELOS_PERIOD_CLOSED`)
- Test: `apps/worker/lib/outbox-rules.test.ts` or the existing outbox test file next to the classification you find

**Interfaces:**
- Consumes: `loginErrorMessage`, `errorMessage` from `@fuelos/core`; the Edge Function's `FUELOS_SALES_NOT_ENABLED`.
- Produces: login shows the dedicated message without a retry loop; `FUELOS_FEATURE_DISABLED` and `FUELOS_SALES_NOT_ENABLED` are classified as terminal business rejections, the same class as `FUELOS_PERIOD_CLOSED`.

- [ ] **Step 1: Write the failing test** next to the existing classification tests: the two new codes classify exactly like `FUELOS_PERIOD_CLOSED` (terminal, not retried).
- [ ] **Step 2: Run to verify failure** — `npm test -w apps/worker` — Expected: FAIL.
- [ ] **Step 3: Implement** the classification entries and make the roster/login error state show `loginErrorMessage(code)` for `FUELOS_SALES_NOT_ENABLED` with no «إعادة المحاولة» button. Shifts already open and queued sales keep syncing: change nothing in that path.
- [ ] **Step 4: Run to verify pass** — `npm test -w apps/worker && npm run lint -w apps/worker` — Expected: PASS.
- [ ] **Step 5: Commit** — `git add apps/worker && git commit -m "feat(worker): sales-not-enabled state"`

---

### Task 6: Whole-repo check and preview

**Files:** none new.

- [ ] **Step 1: Run everything** — `npm run lint && npm test && npm run build` from the repo root — Expected: all pass.
- [ ] **Step 2: Deploy previews** of admin, owner-web and worker to Vercel (no `main` merge) and give the owner the three preview links.
- [ ] **Step 3: Walk the checklist on the previews against the live database** and report each result: admin station page shows nine switches; turning Sales off with Debts on shows the dependents dialog; saving as non-admin is refused with a mapped message; owner-web shows lock icons and the exact lock text for a locked route typed by hand; switching station reloads switches; offline shows the retry banner; worker login with Sales off shows the dedicated message; customer app lists still render when a station disappears (`publish` off).
- [ ] **Step 4: Stop.** The owner tests his own station «معد» on the free set and approves before anything merges.
