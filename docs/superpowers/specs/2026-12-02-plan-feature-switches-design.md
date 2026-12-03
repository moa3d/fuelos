# USD plans and per-station feature switches — design

Date: 2026-12-02. Status: awaiting owner approval. Owner of the decision: Abid (non-technical; replies in Arabic).
This is project 1 of 2. Project 2 (QR "visit card" discounts, see "Out of scope") gets its own brainstorm and design afterwards.

## Intent and why

Abid sells FuelOS to station owners and wants to decide, per owner, exactly which parts of the owner dashboard that
owner can use, matching what he agreed with that owner. Today every station gets everything: the `plans.features` and
`plans.limits` data exists but nothing reads it, and prices are bare numbers (150000 / 300000 / 250000) with no currency.
He also wants (a) prices in US dollars, and (b) a **free plan**: a station that only publishes fuel prices and live
status, runs offers, and receives complaints, with no workers, no sales, no extra stations. The free plan is the entry
point and a sales funnel: locked sections are visible so the owner asks Abid to unlock them.

## Goals

- Eight section switches **per station** plus one **per organization** (multi-station), changed only by platform admins
  from the admin app, enforced **in the database** (RLS / RPCs), not only on screen.
- Plans priced in USD, with the currency stored on the plan; a free plan at 0.
- Owner dashboard shows every section; disabled ones are visible with a lock icon, and opening one shows exactly:
  «هذا القسم غير مفعّل لمحطتك، تواصل مع FuelOS لتفعيله».
- Rollout changes nothing for anyone until Abid switches something off.

## Non-goals

- No automatic locking on trial end or late payment; subscription status stays informational. No online payments.
- `plans.limits` (user count, station count) stays unenforced, as today.
- No per-section pricing / MRR for the multi-station add-on (see Constraints). No self-service upgrade by owners.
- No change to customer sign-up, worker PIN login mechanics, or the MFA project.

## Anti-goals (a failure even if it technically works)

- Losing or blocking data already recorded: a switch-off must never delete rows, reject queued offline sales that were
  made while the station was enabled, or stop an open shift from being closed.
- Gaps in the books: accounting entries created automatically by sales, deliveries and expenses must keep posting while
  the Accounting switch is off, so switching it on later shows a complete ledger.
- An owner locked out by a bug at rollout. A platform admin locked out of the station data they support.
- A raw database error ever shown to an owner; the same lock message is shown everywhere a locked section is hit.

## Constraints found in the project (2026-12-02)

- `plans`: 3 rows (basic 150000 / pro 300000 / network 250000 per station), columns `monthly_price numeric`,
  `per_station`, `limits jsonb`, `features text[]`; no currency. `subscriptions`: 2 rows (النور = pro/active,
  معد = basic/trial); 4 of 6 stations (2 duplicate "ابو الهيف" in setup, "محطة ابو الهيف", "تجريبي") have none.
- `subscription_payments` (3 rows, append-only trigger, `amount` without currency, written by
  `record_subscription_payment`) and `mrr_snapshots` (3 rows, `amount` without currency, written by `snapshot_mrr`,
  which multiplies price by station count when `per_station`). The existing amounts follow the old plan prices and are
  assumed to be Syrian pounds (no currency is stored; to be confirmed by Abid).
- Role helpers (`has_station_role`, `is_owner`, `is_finance`, `require_role`, ...) know roles, not sections, so they
  cannot carry this rule; section checks must be added at each section's tables and RPCs.
- Free-plan pieces already work without shifts: `set_station_status(p_station, p_open, p_crowd)` sets open/closed and
  crowd manually (`station_live_row` prefers it), `publish_price`, `create_station_promo`/`end_station_promo` (offers and
  their push), and `complaints` / `complaint_messages`.
- Worker app goes through `attendant-pin-login` (Edge Function), `device_roster`, `open_shift`, `start_leg`,
  `switch_pump`, `record_sale`, `submit_shift`; sessions may be offline and sync later.
- `customers.qr_token` exists; nothing scans it yet.

## Approaches considered

1. **Plan decides sections** (rejected by owner: he makes custom deals per owner).
2. **Per-station switches, plan is only name + price (chosen by the owner).** Simple, matches how he sells. Cost: a plan
   name does not guarantee its contents, so plan names describe the usual contents and the admin screen shows the real
   switches next to the plan.
3. Plan = default + per-owner overrides (offered, not chosen).

## The decided design

**Sections.** Station switches: `publish` (prices, live status, appears in the customer app), `offers`, `sales`
(sales, shifts, approvals, devices, worker app), `inventory` (tanks, measurements, deliveries, stock), `debts` (company
credit accounts, company payments, credit sales), `accounting` (journal, periods, expenses, suppliers),
`reports` (advanced reports and analytics), `loyalty` (programs, tiers, points). Organization switch: `multi_station`
(owner may create further stations). Always available, not switchable: dashboard, settings, complaints.
Rule enforced in the database: `debts`, `accounting` and `reports` cannot be on unless `sales` is on; turning `sales`
off while any of them is on is refused with a clear error, and the admin screen offers "turn off the dependents too".

**Plans (names describe usual contents; the plan row holds only name, price, currency).**
`مجانية` 0 USD (publish, offers; complaints always on) — `تشغيل` placeholder 35 USD (adds sales, inventory, debts) —
`متكاملة` placeholder 60 USD (adds accounting, reports, loyalty). Multi-station is a switch priced by agreement.
Prices are data editable by a platform admin at any time; the two numbers are placeholders until Abid sets them.
Plan rows get `currency` (default `USD`); `basic/pro/network` are retired (kept, marked inactive, because history
references them). The existing `plans.features` column is repurposed as the **suggested** sections for that plan, used
only to pre-tick the switches when a station is created or its plan assigned; it never overrides switches later.
Payments and MRR snapshots get a `currency` column; the existing 3 + 3 rows are marked `SYP`, not converted; new MRR
snapshots are USD and every report groups by currency, never sums across currencies. The multi-station add-on is
billed by agreement and recorded only as payments (it is not part of MRR).

**Database (built by Cowork, never by Claude Code).**
- A table of switches (working name `station_features`: station, feature, enabled, changed_by, changed_at) and the
  org-level one; RLS on, writes only through the admin RPC below.
- `station_has_feature(p_station, p_feature) -> boolean`; platform staff and active access grants bypass it, so
  platform support always sees station data. Section tables' policies and section RPCs call it; refused calls raise a
  stable error code `feature_disabled` that the apps map to the lock message.
- `my_station_features(p_station) -> text[]` for any station member, so apps draw locks without touching protected rows.
- `admin_set_station_features(...)` / org equivalent: platform admin only, enforces the dependency rule, writes an
  `audit_log` row per change (actor, station, feature, from, to).
- Switch-off semantics: locked = the owner app and RPCs can neither read nor write that section; data stays intact and
  returns when switched on. Automatic postings made inside `record_sale`, `record_fuel_delivery`, `post_expense` and
  similar SECURITY DEFINER routines are not gated by `accounting`, and the stock movements that sales create are not
  gated by `inventory`. For `sales`: only starting new shifts/legs is refused; an open shift can still be closed and
  queued offline sales still sync. With `debts` off, credit (آجل) sales are refused in `record_sale` while cash sales
  continue. With `loyalty` off, no new points accrue (my call); existing points are kept.
- `publish` off removes the station from the customer app's station list, price board and map (`public_stations`,
  `station_live_row`). `loyalty` off hides points for that station in the customer app.
- Worker side: `attendant-pin-login` and `device_roster` return a distinct "sales not enabled" reason when `sales` is off,
  so the worker app can say so instead of failing generically. With sales off the roster lists only workers who still have a shift open, so they can sign in to close it (anyone else gets the "sales not enabled" answer);
  an offline sale made before the switch-off still syncs for up to 7 days (device clock).
- Rollout seed: every existing station gets all eight switches on and every organization gets `multi_station` on, so
  nothing changes at deploy. New stations: from `admin_create_station`, the chosen plan's suggested sections (free plan
  if none); from `create_station` by an owner, copy of that organization's oldest station.
- The two existing subscriptions move to the new plans: النور (pro) → متكاملة, معد (basic trial) → مجانية; the other
  four stations stay without a subscription.
- SQL tests in `supabase/tests/`, with simulated JWTs: each section refused when off and allowed when on for an owner
  and a shift manager; platform staff unaffected; dependency rule; non-admin cannot change switches; audit row;
  automatic posting continues with `accounting` off; open shift closes and offline sales sync after `sales` is switched
  off; `publish` off hides the station publicly; currency columns and per-currency MRR; migration changes no behaviour.

**Apps (built by Claude Code from the plan).**
- admin: on each station page, a "الأقسام" block with the eight switches (plan name and its price shown beside them,
  suggested sections pre-ticked on create/plan change, dependents prompt, confirmation before turning anything off) and
  the organization's multi-station switch; the plans page shows prices in USD; subscription payment and MRR views
  group by currency.
- owner-web: navigation shows every section, locked ones with a lock icon; each section route checks
  `my_station_features` and shows the lock page; any `feature_disabled` error from the API shows the same page.
- worker: show the "sales not enabled" state from the new reason instead of a generic failure.
- customer: nothing new on screen beyond stations/points appearing or disappearing from existing lists.
- Arabic copy, RTL, existing components. The lock message is the exact text above.

**Rollout (each step verified before the next).**
1. Cowork ships the database pieces with everything on; tests pass; advisors clean.
2. Claude Code ships the screens on a preview; Abid tests it.
3. Abid switches his own station (معد) to the free set and walks the free experience end to end in all four apps.
4. Only with his explicit approval does anything merge to `main`; Abid then sets real prices and switches per owner.

## Out of scope here (project 2)

QR "visit card": the owner scans the customer's personal QR, a visit is recorded (once per customer per station per
day), and after the owner-chosen number of visits the customer gets an owner-defined discount (percentage or fixed
amount, applied by the owner, then marked used by another scan), visible to the owner and in the customer's app. It
sits inside the `offers` section. No liters or amounts are recorded. Until it exists, the free plan uses today's offers.

## Calls made by the designer (Abid can change any of these)

- Locked means no read at all, including old data; data is kept and returns when unlocked.
- Plan prices 35 and 60 USD are placeholders; existing Syrian-pound records stay Syrian pounds, unconverted.
- The two existing subscriptions are remapped as above; four stations without subscriptions are left alone.
- Plan `features` becomes a suggestion list for pre-ticking, not an enforced link.
- Only platform admins (not support staff) can change switches.
- `multi_station` is per organization, the other eight per station.

## Corrections made while building (2026-12-02)

- Price publishing (`publish_price`, the owner's `/prices` page) is open when `publish` **or** `sales` is on, because a
  station that sells needs its prices even without the publishing section.
- `reports` has no database object: it is enforced by the apps only (and by the rule that it requires `sales`).
- Subscription payments take the currency of the plan; there is no currency argument on `record_subscription_payment`.
- `my_station_features` also returns `multi_station` when the organization has it.
- The dashboard summary shows no sales or finance figures when those sections are locked.
- Old plans (basic, pro, network) stay in the database as inactive Syrian-pound plans; only active plans are offered.
- A station created by an owner through `create_station` with no earlier station starts on the free set (publish, offers).

## Left to the builder

Exact table, function and error-code names; which section tables are guarded by RLS and which only by RPC; the exact
list of analytics queries that make up "advanced reports"; whether `record_fuel_delivery` needs a null-supplier path
when `accounting` is off; UI layout of the switches block; where in owner-web the route guard lives.
