# Customer Home Tiles and Bottom Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show stations on the customer home page as square tiles in a two-column grid, replace the six-tab bottom bar
with a modern five-tab bar visible to guests too, and add an «حسابي» page that holds vehicles, complaints and logout.

**Architecture:** Presentation-only change in `apps/customer`. Pure decisions (fuel labels and colours, price states,
crowd words, active tab, guest links, avatar initial) live in `lib/*-rules.ts` with `node --test` tests; components stay
presentational. No database, RPC or Edge Function change.

**Tech Stack:** Next.js 16 (app router, client components), React 19, Tailwind 4 with `@fuelos/ui` tokens, Supabase JS,
`node --test` for `lib/*.test.ts`.

**Spec:** `docs/superpowers/specs/2026-12-16-customer-home-redesign-design.md`
(mockup: `docs/superpowers/specs/2026-12-16-customer-home-redesign.png`)

## Global Constraints

- Never touch `supabase/` and run no database commands (Cowork owns it).
- Arabic RTL; use existing tokens (`bg-surface-card`, `text-text-secondary`, `shadow-card`, `rounded-[18px]` …) and
  `StatusBadge` from `@fuelos/ui`; touch targets ≥ 44 px; visible focus ring `focus-visible:outline-brand-primary`.
- Fuel colours: بنزين 90 `#10B981`, بنزين 95 `#0284C7`, ديزل `#15394F`, any other fuel `#94A3B8`.
- Copy, verbatim: «عرض», «قليل», «نفد», «—», «المحطات», «الأسعار بـ ل.س لكل لتر» (label via `currencyLabel("SYP")`),
  «زحمة متوسطة», «زحمة شديدة», tabs «الرئيسية» «فواتيري» «بطاقتي» «المكافآت» «حسابي», page «حسابي»,
  rows «سياراتي» («سياراتك المسجّلة»), «الشكاوى» («تابع شكاواك وردود المحطات»), «تسجيل الخروج».
- Tests: `npm test -w apps/customer`; also `npm run lint -w apps/customer` and `npm run build -w apps/customer`.
- Branch `feat/customer-home-tiles` from `main`; open a PR at the end; never merge, never push to `main`.

## Review Focus

- A long station name on a 360 px phone: the name truncates with an ellipsis; prices are never cut or wrapped.
- A station with four or more fuels (or only one): the tile grows taller (square is a minimum), nothing is clipped.
- The last row of tiles and the last list item on private pages stay reachable above the fixed bar and the raised card
  button, including the iPhone home-indicator area (`env(safe-area-inset-bottom)`).
- No location and no crowd data: the tile shows no empty separator, no "undefined" (pinned by `tileMetaLine` tests).
- A guest who signs in sees the bar switch to real links without a manual reload (home already re-reads access on
  sign-in; station and ads pages read it on load).

---

### Task 1: Station tiles on the home page

**Files:**
- Create: `apps/customer/lib/tile-rules.ts`, `apps/customer/lib/tile-rules.test.ts`
- Create: `apps/customer/components/StationTile.tsx`
- Modify: `apps/customer/app/page.tsx`

**Interfaces:**
- Consumes: `DirectoryStation`, `DirectoryProduct` (`lib/stations-rules.ts`), `Availability` (`lib/prices-rules.ts`),
  `openBadge`, `formatMoney` (`@fuelos/core`).
- Produces: `StationTile` props `{ name: string; href: string; open: ReactNode; closed: boolean; meta: string | null;
  offer: boolean; rows: TileRow[] }` with
  `TileRow = { id: string; label: string; color: string; state: TilePriceState; price: string | null }`
  (both `StationTile` and `TileRow` exported from `components/StationTile.tsx`; `TilePriceState` from `lib/tile-rules.ts`).

- [ ] **Step 1: Write the failing tests** in `lib/tile-rules.test.ts` (same style as `stations-rules.test.ts`):

```ts
test("shortFuelLabel keeps the octane number, else the name", () => {
  assert.equal(shortFuelLabel("بنزين 90"), "90");
  assert.equal(shortFuelLabel("بنزين 95"), "95");
  assert.equal(shortFuelLabel("ديزل"), "ديزل");
  assert.equal(shortFuelLabel("  مازوت "), "مازوت");
});
test("fuelColor", () => {
  assert.equal(fuelColor("بنزين 90"), "#10B981");
  assert.equal(fuelColor("بنزين 95"), "#0284C7");
  assert.equal(fuelColor("ديزل"), "#15394F");
  assert.equal(fuelColor("مازوت"), "#15394F");
  assert.equal(fuelColor("غاز"), "#94A3B8");
});
test("tilePriceState", () => {
  assert.equal(tilePriceState({ price: "140", availability: "available" }), "price");
  assert.equal(tilePriceState({ price: "140", availability: null }), "price");
  assert.equal(tilePriceState({ price: "145", availability: "limited" }), "limited");
  assert.equal(tilePriceState({ price: "145", availability: "unavailable" }), "out");
  assert.equal(tilePriceState({ price: null, availability: "available" }), "none");
});
test("crowdWord", () => {
  assert.equal(crowdWord("medium"), "زحمة متوسطة");
  assert.equal(crowdWord("high"), "زحمة شديدة");
  assert.equal(crowdWord("none"), null);
  assert.equal(crowdWord(null), null);
});
test("tileMetaLine joins only what exists", () => {
  assert.equal(tileMetaLine("≈ 1.4 كم", "medium"), "≈ 1.4 كم · زحمة متوسطة");
  assert.equal(tileMetaLine("≈ 1.4 كم", null), "≈ 1.4 كم");
  assert.equal(tileMetaLine(undefined, "high"), "زحمة شديدة");
  assert.equal(tileMetaLine(undefined, null), null);
});
```

- [ ] **Step 2: Run `npm test -w apps/customer`.** Expected: FAIL, `tile-rules.ts` not found.

- [ ] **Step 3: Implement in `lib/tile-rules.ts`:** `shortFuelLabel(name: string): string` (trimmed; if it contains a
  number return the last number), `fuelColor(name: string): string` (90 → `#10B981`, 95 → `#0284C7`, contains «ديزل»
  or «مازوت» → `#15394F`, else `#94A3B8`), `type TilePriceState = "price" | "limited" | "out" | "none"`,
  `tilePriceState(p: { price: string | null; availability: Availability | null }): TilePriceState` (unavailable wins
  over a price), `type Crowd = "none" | "medium" | "high"` (local, matches `DirectoryStation["crowd"]`),
  `crowdWord(c: Crowd | null): string | null`, `tileMetaLine(distance: string | undefined, crowd: Crowd | null): string | null` (joined with « · »). No runtime imports (types only), like `stations-rules.ts`.

- [ ] **Step 4: Run `npm test -w apps/customer`.** Expected: all PASS.

- [ ] **Step 5: Build `components/StationTile.tsx`** with the Produces props. Whole tile is one `Link` to `href`
  (accessible name = station name). Layout as in the mockup: `aspect-square` as a minimum (`min-h` square, may grow),
  `rounded-[20px]`, border + `shadow-card`, `p-3`; top: `open`; then name (`text-heading-h3-16`, `truncate`), then
  `meta` (12 px, `text-text-secondary`, omitted when null); a dashed top border, then one row per `TileRow`: an 8 px
  square in `color`, `label`, and on the far side the price (15 px bold) for `price`, price + «قليل»
  (`text-status-warning-700`, 10 px) for `limited`, «نفد» (`text-text-muted`) for `out`, «—» for `none`.
  `offer` → «عرض» corner ribbon (start-top corner, `bg-status-warning`). `closed` → muted surface and muted name/prices.

- [ ] **Step 6: Change `app/page.tsx`:** remove the «خروج» button and the «تسجيل الدخول» link (and the now-unused
  `supabase` import); the header keeps only the greeting/title and subtitle. Replace the `StationCard` list with a
  `grid grid-cols-2 gap-3` of `StationTile`, preceded by one line: «المحطات» (`text-heading-h3-16`) and
  `الأسعار بـ ${currencyLabel("SYP")} لكل لتر` (12 px, secondary). Replace `stationCardProps` with
  `stationTileProps(s, here)`: `open` = `StatusBadge` from `openBadge(s.isOpen)`, `closed = s.isOpen === false`,
  `meta = tileMetaLine(distance, s.crowd)`, `offer = s.offer !== null`, `rows` from `s.products` with the price
  formatted by `formatMoney` without the currency label. The skeleton becomes four square placeholders in the grid.
  Leave `{signedIn && <BottomNav />}` as is (Task 2 changes it). Keep `StationCard.tsx` only if still imported.

- [ ] **Step 7: Run `npm test -w apps/customer && npm run lint -w apps/customer`.** Expected: PASS, no lint errors.

- [ ] **Step 8: Commit** `feat(customer): station tiles grid on home, remove login/logout from header`.

---

### Task 2: Five-tab bottom bar, visible to guests

**Files:**
- Create: `apps/customer/lib/nav-rules.ts`, `apps/customer/lib/nav-rules.test.ts`
- Modify: `apps/customer/components/BottomNav.tsx`, `apps/customer/components/Icon.tsx` (add `user`)
- Modify: `apps/customer/app/page.tsx`, `apps/customer/app/(private)/layout.tsx`,
  `apps/customer/app/station/[id]/page.tsx`, `apps/customer/app/ads/page.tsx`

**Interfaces:**
- Produces: `type TabKey = "home" | "invoices" | "card" | "rewards" | "account"`;
  `NAV_TABS: readonly { key: TabKey; label: string; href: string }[]` in the order home, invoices, card, rewards,
  account with hrefs `/`, `/invoices`, `/card`, `/rewards`, `/account`; `activeTab(pathname: string): TabKey | null`;
  `tabHref(key: TabKey, signedIn: boolean): string`; `BottomNav({ signedIn }: { signedIn: boolean })`.

- [ ] **Step 1: Write the failing tests** in `lib/nav-rules.test.ts`:

```ts
test("NAV_TABS order and labels", () => {
  assert.deepEqual(NAV_TABS.map((t) => t.label), ["الرئيسية", "فواتيري", "بطاقتي", "المكافآت", "حسابي"]);
});
test("activeTab", () => {
  assert.equal(activeTab("/"), "home");
  assert.equal(activeTab("/station/abc"), "home");
  assert.equal(activeTab("/ads"), "home");
  assert.equal(activeTab("/invoices"), "invoices");
  assert.equal(activeTab("/invoices/42"), "invoices");
  assert.equal(activeTab("/card"), "card");
  assert.equal(activeTab("/rewards"), "rewards");
  assert.equal(activeTab("/account"), "account");
  assert.equal(activeTab("/vehicles"), "account");
  assert.equal(activeTab("/complaints"), "account");
  assert.equal(activeTab("/invoicesx"), null);
  assert.equal(activeTab("/login"), null);
});
test("tabHref sends guests to login except home", () => {
  assert.equal(tabHref("home", false), "/");
  assert.equal(tabHref("card", false), "/login");
  assert.equal(tabHref("account", false), "/login");
  assert.equal(tabHref("rewards", true), "/rewards");
  assert.equal(tabHref("account", true), "/account");
});
```

- [ ] **Step 2: Run `npm test -w apps/customer`.** Expected: FAIL, `nav-rules.ts` not found.

- [ ] **Step 3: Implement `lib/nav-rules.ts`** with the Produces names (prefix match on a path segment boundary, so
  `/invoicesx` matches nothing).

- [ ] **Step 4: Run `npm test -w apps/customer`.** Expected: all PASS.

- [ ] **Step 5: Rewrite `components/BottomNav.tsx`** as `BottomNav({ signedIn })`: fixed full-width bar, white,
  top border, `pb-[env(safe-area-inset-bottom)]`, five `Link`s from `NAV_TABS` with `tabHref`. Ordinary tab: icon
  above an 11 px label; active tab (`activeTab(usePathname())`): icon inside a 56×30 rounded-full pill
  (`bg-brand-primary-50`, `text-brand-primary`), label `text-text-primary`, `aria-current="page"`. The `card` tab is
  a 58 px circle raised about 28 px above the bar, gradient from `brand-action` to `brand-primary`, white `qr` icon,
  4 px white ring, label «بطاقتي» bold below it. Icons: home `home`, invoices `receipt`, card `qr`, rewards `gift`,
  account `user` (add `user` to `Icon.tsx`: head circle and shoulders, same stroke style). Keep `aria-label="أقسام التطبيق"`.

- [ ] **Step 6: Render the bar for everyone:** `app/page.tsx`, `station/[id]/page.tsx` and `ads/page.tsx` render
  `<BottomNav signedIn={signedIn} />` unconditionally (while access is loading pass `false`); the `(private)` layout
  renders `<BottomNav signedIn />`. Every page that shows the bar gets bottom padding that clears the bar and the
  raised button (replace `pb-24`/`pb-10` with one shared value, e.g. `pb-32`).

- [ ] **Step 7: Run `npm test -w apps/customer && npm run lint -w apps/customer`.** Expected: PASS.

- [ ] **Step 8: Commit** `feat(customer): five-tab bottom bar with raised card button, shown to guests`.

---

### Task 3: «حسابي» page

**Files:**
- Create: `apps/customer/lib/account-rules.ts`, `apps/customer/lib/account-rules.test.ts`
- Create: `apps/customer/app/(private)/account/page.tsx`

**Interfaces:**
- Consumes: `useCustomer()` (`app/(private)/customer-context.tsx`), `supabase()`, `Icon` names `car`, `message`,
  `logout`, `chevron-left`; tab key `account` from Task 2.
- Produces: `avatarInitial(name: string | null, email: string | null): string`; `displayName(name: string | null): string`.

- [ ] **Step 1: Write the failing tests** in `lib/account-rules.test.ts`:

```ts
test("avatarInitial", () => {
  assert.equal(avatarInitial("معد الصطام", "a@b.c"), "م");
  assert.equal(avatarInitial("  ", "abc@x.com"), "A");
  assert.equal(avatarInitial(null, null), "؟");
});
test("displayName", () => {
  assert.equal(displayName("معد"), "معد");
  assert.equal(displayName("  "), "زبون");
  assert.equal(displayName(null), "زبون");
});
```

- [ ] **Step 2: Run `npm test -w apps/customer`.** Expected: FAIL, `account-rules.ts` not found.

- [ ] **Step 3: Implement both functions** (trim; email initial upper-cased).

- [ ] **Step 4: Run `npm test -w apps/customer`.** Expected: all PASS.

- [ ] **Step 5: Build `app/(private)/account/page.tsx`:** title «حسابي» (`text-heading-h1-24`); a profile card with a
  52 px gradient circle holding `avatarInitial`, `displayName(name)` and the email from `supabase().auth.getUser()`
  (omit the line until it loads); a card with two 64 px rows linking to `/vehicles` («سياراتي», «سياراتك المسجّلة»,
  icon `car`) and `/complaints` («الشكاوى», «تابع شكاواك وردود المحطات», icon `message`), each with a 40 px tinted icon
  box and a chevron at the end; a separate card with a button row «تسجيل الخروج» in `text-status-danger-700` with a
  `bg-status-danger-50` icon box (`logout`). The button calls `supabase().auth.signOut()` and shows a busy state; the
  layout's existing `SIGNED_OUT` handler navigates away, so add no navigation here.

- [ ] **Step 6: Run `npm test -w apps/customer && npm run lint -w apps/customer`.** Expected: PASS.

- [ ] **Step 7: Commit** `feat(customer): account page with vehicles, complaints and logout`.

---

### Task 4: Verify and open the PR

- [ ] **Step 1: Run** `npm test -w apps/customer && npm run lint -w apps/customer && npm run build -w apps/customer`.
  Expected: all tests pass, no lint errors, build succeeds. Also run the other apps' builds if `@fuelos/ui` or
  `@fuelos/core` changed (they should not).
- [ ] **Step 2: Check the Review Focus list** against the code (truncate + `min-w-0` on names, tiles not fixed-height,
  bottom padding on every page with the bar, no empty separator, guest bar after sign-in) and fix what fails.
- [ ] **Step 3: Push `feat/customer-home-tiles` and open a PR** titled «واجهة الزبون: مربعات المحطات وشريط سفلي جديد
  وصفحة حسابي», linking the spec and mockup. Do not merge. Report the customer preview link.
