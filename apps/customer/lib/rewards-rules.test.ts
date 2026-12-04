import assert from "node:assert/strict";
import { test } from "node:test";
import { endingSoon, nextTier, offerBadge, offerStatus, parseTiers, rewardViews, sortOffers, type OfferItem } from "./rewards-rules.ts";
import type { Here } from "./distance.ts";

test("offer status by its own start/end window", () => {
  const now = Date.parse("2026-09-24T00:00:00Z");
  assert.equal(offerStatus("2026-09-01T00:00:00Z", "2026-09-30T00:00:00Z", now), "active");
  assert.equal(offerStatus("2026-09-01T00:00:00Z", "2026-09-20T00:00:00Z", now), "expired");
  assert.equal(offerStatus("2026-10-01T00:00:00Z", "2026-10-30T00:00:00Z", now), "expired"); // not started yet
});

test("offer badge tones", () => {
  assert.deepEqual(offerBadge("active"), { tone: "success", label: "فعّال" });
  assert.deepEqual(offerBadge("expired"), { tone: "neutral", label: "منتهٍ" });
});

test("the nearest tier still ahead, as in the design (1,240 of 1,500 → 260 left)", () => {
  const tiers = [{ title: "قهوة مجانية", pointsThreshold: 500 }, { title: "غسيل سيارة مجاني", pointsThreshold: 1500 }];
  assert.deepEqual(nextTier(tiers, 1240), { title: "غسيل سيارة مجاني", pointsNeeded: 260 });
  assert.equal(nextTier(tiers, 2000), null);
  assert.equal(nextTier([], 100), null);
});

test("rewardViews marks ready when balance >= threshold, leaves pointsLeft=0 when ready", () => {
  const tiers = [
    { id: "a", title: "لتر مجاني", pointsRequired: 50 },
    { id: "b", title: "غسيل", pointsRequired: 200 },
  ];
  const result = rewardViews(tiers, 120);
  assert.equal(result.length, 2);
  assert.equal(result[0].ready, true);
  assert.equal(result[0].pointsLeft, 0);
  assert.equal(result[1].ready, false);
  assert.equal(result[1].pointsLeft, 80);
  assert.deepEqual(rewardViews([], 120), []);
});

test("parseTiers: drops bad rows, non-array gives []", () => {
  const rows = [
    { id: "a", title: "جائزة", points_threshold: 100 },
    { id: "b", title: "مكافأة", points_threshold: "not-a-number" },
    { title: "no-id", points_threshold: 50 },
    { id: "c", title: "أخرى", points_threshold: Infinity },
    { id: "d", title: "كبيرة", points_threshold: 500 },
  ];
  const result = parseTiers(rows);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, "a");
  assert.equal(result[1].id, "d");
  assert.deepEqual(parseTiers("not-an-array"), []);
  assert.deepEqual(parseTiers(null), []);
  assert.deepEqual(parseTiers(undefined), []);
});

test("endingSoon: 3h → true; 30h → false; already past → false; null → false", () => {
  const now = Date.parse("2026-09-24T12:00:00Z");
  assert.equal(endingSoon("2026-09-24T15:00:00Z", now), true);
  assert.equal(endingSoon("2026-09-25T18:00:00Z", now), false);
  assert.equal(endingSoon("2026-09-24T10:00:00Z", now), false);
  assert.equal(endingSoon(null, now), false);
});

test("sortOffers with here: nearest first; lat=null last; ties by endsAt", () => {
  const here: Here = { lat: 0, lng: 0 };
  const now = Date.parse("2026-09-24T00:00:00Z");
  const makeOffer = (key: string, lat: number | null, lng: number | null, endsAt: string | null): OfferItem => ({
    key, stationId: key, stationName: "", title: "", description: null, endsAt, code: null, lat, lng,
  });
  const a = makeOffer("A", 0, 1, "2026-09-25T00:00:00Z");
  const b = makeOffer("B", 0, 2, "2026-09-25T00:00:00Z");
  const c = makeOffer("C", null, null, null);
  const result = sortOffers([b, c, a], here, now);
  assert.equal(result[0].key, "A");
  assert.equal(result[1].key, "B");
  assert.equal(result[2].key, "C");

  // ties by endsAt: earlier date first, null last
  const d = makeOffer("D", 0, 1, "2026-09-24T06:00:00Z");
  const e = makeOffer("E", 0, 1, "2026-09-24T12:00:00Z");
  const f = makeOffer("F", 0, 1, null);
  const tieResult = sortOffers([f, e, d], here, now);
  assert.equal(tieResult[0].key, "D");
  assert.equal(tieResult[1].key, "E");
  assert.equal(tieResult[2].key, "F");

  // empty doesn't throw
  assert.doesNotThrow(() => sortOffers([], null, Date.now()));
});

test("sortOffers without here: soonest endsAt first, null last", () => {
  const now = Date.parse("2026-09-24T00:00:00Z");
  const makeOffer = (key: string, endsAt: string | null): OfferItem => ({
    key, stationId: key, stationName: "", title: "", description: null, endsAt, code: null, lat: null, lng: null,
  });
  const x = makeOffer("X", "2026-09-25T00:00:00Z");
  const y = makeOffer("Y", "2026-09-26T00:00:00Z");
  const z = makeOffer("Z", null);
  const result = sortOffers([y, z, x], null, now);
  assert.equal(result[0].key, "X");
  assert.equal(result[1].key, "Y");
  assert.equal(result[2].key, "Z");
});
