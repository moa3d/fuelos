# Customer Name Step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every signed-in customer must have a name: a mandatory «ما اسمك؟» screen for anyone without one, and a way
to change it from «حسابي».

**Architecture:** A new public route `/name` (outside the `(private)` group) reads and saves `customers.full_name`
through the existing `customer_self` RLS policy. The home page and the `(private)` layout send a nameless signed-in
customer there. Pure rules live in `lib/name-rules.ts` with `node --test`. No database change.

**Tech Stack:** Next.js 16 app router (client components), Supabase JS, Tailwind 4 + `@fuelos/ui`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-16-customer-name-step-design.md`

## Global Constraints

- Never touch `supabase/` and run no database commands.
- Arabic RTL, existing tokens and `@fuelos/ui` components (`Input`, `Button`, `AlertBanner`).
- Copy, verbatim: title «ما اسمك؟» (edit mode «تعديل الاسم»), subtitle «يظهر اسمك للمحطة عند التعبئة», field label
  «الاسم», button «متابعة» (edit mode «حفظ»), errors «اكتب اسمك», «الاسم قصير جداً», «الاسم طويل جداً (40 حرفاً كحد
  أقصى)», save failure «تعذّر حفظ الاسم، حاول مرة أخرى», link «تسجيل الخروج», account link «تعديل».
- Name rule: trim, collapse inner whitespace to one space, length 2 to 40 counted in characters (`[...s].length`).
- Tests: `npm test -w apps/customer`; also `npm run lint -w apps/customer` and `npm run build -w apps/customer`.
- Branch `feat/customer-name-step` from `main`; open a PR at the end; never merge, never push to `main`.

## Review Focus

- A customer whose `customers` row does not exist yet (first sign-in after email confirmation): saving must still
  work, so save with `upsert({ id, full_name })`, not `update`.
- Saving while offline or on an RLS/network error: the screen stays, shows the save-failure message, keeps the typed
  text, and the button becomes usable again.
- No redirect loop: `/name` itself never redirects to `/name`; a customer who already has a name and opens `/name`
  without `next` still sees the edit form (it is the edit screen).
- A nameless customer must not be trapped: «تسجيل الخروج» on the mandatory screen signs out and goes to `/`.
- `next` from the address bar can never send the user off-site (pinned by `safeNext` tests).

---

### Task 1: Name rules

**Files:**
- Create: `apps/customer/lib/name-rules.ts`, `apps/customer/lib/name-rules.test.ts`

**Interfaces:**
- Produces: `normalizeName(raw: string): string`; `nameError(raw: string): string | null`;
  `needsName(name: string | null | undefined): boolean`; `safeNext(next: string | null | undefined): string`.

- [ ] **Step 1: Write the failing tests** in `lib/name-rules.test.ts` (style of `stations-rules.test.ts`):

```ts
test("normalizeName trims and collapses spaces", () => {
  assert.equal(normalizeName("  معد   محمد  "), "معد محمد");
  assert.equal(normalizeName("\tأحمد\n"), "أحمد");
});
test("nameError", () => {
  assert.equal(nameError(""), "اكتب اسمك");
  assert.equal(nameError("   "), "اكتب اسمك");
  assert.equal(nameError("م"), "الاسم قصير جداً");
  assert.equal(nameError("مع"), null);
  assert.equal(nameError("أ".repeat(40)), null);
  assert.equal(nameError("أ".repeat(41)), "الاسم طويل جداً (40 حرفاً كحد أقصى)");
  assert.equal(nameError("  " + "أ".repeat(40) + "  "), null);
});
test("needsName", () => {
  assert.equal(needsName(null), true);
  assert.equal(needsName(undefined), true);
  assert.equal(needsName("  "), true);
  assert.equal(needsName("معد"), false);
});
test("safeNext keeps only internal paths", () => {
  assert.equal(safeNext(null), "/");
  assert.equal(safeNext("/account"), "/account");
  assert.equal(safeNext("/rewards?x=1"), "/rewards?x=1");
  assert.equal(safeNext("//evil.com"), "/");
  assert.equal(safeNext("https://evil.com"), "/");
  assert.equal(safeNext("/\\evil.com"), "/");
  assert.equal(safeNext("/name"), "/");
  assert.equal(safeNext("account"), "/");
});
```

- [ ] **Step 2: Run `npm test -w apps/customer`.** Expected: FAIL, `name-rules.ts` not found.
- [ ] **Step 3: Implement `lib/name-rules.ts`** (no runtime imports). `safeNext` accepts only strings that start
  with a single `/`, contain no backslash, and are not `/name` (or `/name?…`); everything else returns `/`.
- [ ] **Step 4: Run `npm test -w apps/customer`.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat(customer): name rules`.

---

### Task 2: The «ما اسمك؟» screen and the redirects

**Files:**
- Create: `apps/customer/app/name/page.tsx`
- Modify: `apps/customer/app/page.tsx`, `apps/customer/app/(private)/layout.tsx`,
  `apps/customer/app/(private)/account/page.tsx`

**Interfaces:**
- Consumes: Task 1 functions; `customerAccess()` (`lib/customer-access.ts`, returns
  `{ kind: "customer"; userId; name } | { kind: "signed-out" } | { kind: "error" }`); `supabase()`.

- [ ] **Step 1: Build `app/name/page.tsx`** (client component; the part that calls `useSearchParams` sits inside a
  `Suspense` boundary as Next requires). On mount call `customerAccess()`: `signed-out` → `router.replace("/login")`;
  `error` → the same message the private layout shows; `customer` → prefill the field with the current name.
  Mode: no saved name → mandatory («ما اسمك؟», «متابعة», a small «تسجيل الخروج» text button that signs out and
  `router.replace("/")`, no back button); saved name → edit («تعديل الاسم», «حفظ», a back link to `safeNext(next)`).
  Subtitle «يظهر اسمك للمحطة عند التعبئة» in both. One `Input` (label «الاسم», `autoComplete="name"`,
  `maxLength={60}`), error from `nameError` shown after the first submit attempt. Submit:
  `supabase().from("customers").upsert({ id: userId, full_name: normalizeName(value) })`; on error show
  «تعذّر حفظ الاسم، حاول مرة أخرى» and stay; on success `router.replace(safeNext(searchParams.get("next")))`.
  Busy state disables the button. Same page width and spacing as the login page (`max-w-[420px] p-6`).

- [ ] **Step 2: Redirect from the home page:** in `app/page.tsx`, when `access` becomes
  `{ kind: "customer" }` and `needsName(access.name)`, call `router.replace("/name")` and render nothing else.
- [ ] **Step 3: Redirect from the private layout:** in `app/(private)/layout.tsx`, when `customerAccess()` returns a
  customer with `needsName(name)`, `router.replace("/name?next=" + encodeURIComponent(pathname))` instead of setting
  `ready` (keep the loading placeholder meanwhile).
- [ ] **Step 4: Edit link in «حسابي»:** the profile card in `app/(private)/account/page.tsx` becomes a `Link` to
  `/name?next=/account` with a small «تعديل» label at its end; whole card is the tap target (≥ 44 px).
- [ ] **Step 5: Run `npm test -w apps/customer && npm run lint -w apps/customer`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(customer): mandatory name step and edit from account`.

---

### Task 3: Verify and open the PR

- [ ] **Step 1: Run** `npm test -w apps/customer && npm run lint -w apps/customer && npm run build -w apps/customer`.
  Expected: all pass, build succeeds.
- [ ] **Step 2: Check the Review Focus list** against the code and fix what fails.
- [ ] **Step 3: Push `feat/customer-name-step` and open a PR** titled «تطبيق الزبون: خطوة كتابة الاسم», linking the
  spec. Do not merge. Report the customer preview link.
