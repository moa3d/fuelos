import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cityHealth, daysUntil, deviceSyncStale, isSeriousAttentionReason, mrrByCurrency, subscriptionBadge, ticketBadge, trialEndingSoon,
} from "./dashboard-rules.ts";

test("MRR is per currency: only active subscriptions, per-station plans multiply, currencies never mix", () => {
  const usd = (status: "active" | "trial" | "past_due" | "cancelled", cents: bigint, perStation = false, stationCount = 1) =>
    ({ status, planMonthlyPriceCents: cents, perStation, stationCount, currency: "USD" });
  assert.deepEqual(mrrByCurrency([
    usd("active", 3500n),
    { status: "active", planMonthlyPriceCents: 30_000_000n, perStation: false, stationCount: 1, currency: "SYP" },
    usd("trial", 6000n),
  ]), { USD: 3500n, SYP: 30_000_000n });
  assert.deepEqual(mrrByCurrency([usd("active", 4000n, true, 3)]), { USD: 12000n });
  assert.deepEqual(mrrByCurrency([usd("past_due", 5000n), usd("cancelled", 9000n)]), {});
  assert.deepEqual(mrrByCurrency([]), {});
});

test("days until, negative once past", () => {
  const now = Date.parse("2026-09-24T00:00:00Z");
  assert.equal(daysUntil("2026-09-27T00:00:00Z", now), 3);
  assert.equal(daysUntil("2026-09-20T00:00:00Z", now), -4);
});

test("badges", () => {
  assert.deepEqual(subscriptionBadge("trial"), { tone: "info", label: "تجربة" });
  assert.deepEqual(subscriptionBadge("active"), { tone: "success", label: "نشط" });
  assert.deepEqual(subscriptionBadge("past_due"), { tone: "danger", label: "متأخر الدفع" });
  assert.deepEqual(ticketBadge("high"), { tone: "danger", label: "عالية" });
  assert.deepEqual(ticketBadge("low"), { tone: "neutral", label: "منخفضة" });
});

test("trial ending soon, within the window and not already expired", () => {
  const now = Date.parse("2026-09-24T00:00:00Z");
  assert.equal(trialEndingSoon("2026-09-26T00:00:00Z", now), true);
  assert.equal(trialEndingSoon("2026-09-30T00:00:00Z", now), false);
  assert.equal(trialEndingSoon("2026-09-20T00:00:00Z", now), false);
  assert.equal(trialEndingSoon(null, now), false);
});

test("device sync staleness: past the threshold only; never-synced (null) isn't flagged here", () => {
  const now = Date.parse("2026-09-24T00:00:00Z");
  assert.equal(deviceSyncStale("2026-09-20T00:00:00Z", now), true); // 4 days ago
  assert.equal(deviceSyncStale("2026-09-22T00:00:00Z", now), false); // 2 days ago
  assert.equal(deviceSyncStale(null, now), false);
});

test("only past-due billing counts as a serious attention reason", () => {
  assert.equal(isSeriousAttentionReason("دفعة الاشتراك متأخرة"), true);
  assert.equal(isSeriousAttentionReason("الفترة التجريبية تنتهي قريباً"), false);
  assert.equal(isSeriousAttentionReason("لم تُزامن أجهزتها منذ 3 أيام"), false);
});

test("a city's health: past-due anywhere in it is «مشكلة», any other issue is «تحتاج متابعة», none is «سليمة»", () => {
  assert.deepEqual(cityHealth([]), { tone: "success", label: "سليمة" });
  assert.deepEqual(cityHealth(["الفترة التجريبية تنتهي قريباً"]), { tone: "warning", label: "تحتاج متابعة" });
  assert.deepEqual(cityHealth(["لم تُزامن أجهزتها منذ 3 أيام", "دفعة الاشتراك متأخرة"]), { tone: "danger", label: "مشكلة" });
});
