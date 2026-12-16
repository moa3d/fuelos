import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseRewards,
  confirmText,
  successText,
  applyRedeem,
  requestFor,
  type RedeemableReward,
  type RedeemResult,
} from "./reward-rules.ts";

test("parseRewards: maps snake_case keys, drops malformed items, returns [] for non-array", () => {
  const raw = [
    { tier_id: "t1", title: "لتر مجاني", points_required: 50, has_code: true },
    { tier_id: "t2", points_required: 30, has_code: false }, // missing title — drop
  ];
  const result = parseRewards(raw);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0], { tierId: "t1", title: "لتر مجاني", pointsRequired: 50, hasCode: true });
  assert.deepEqual(parseRewards(undefined), []);
  assert.deepEqual(parseRewards(null), []);
  assert.deepEqual(parseRewards("string"), []);
  assert.deepEqual(parseRewards({}), []);
});

test("confirmText: formats confirmation question correctly", () => {
  assert.equal(
    confirmText({ title: "لتر مجاني", pointsRequired: 50 }, "أحمد"),
    "صرف «لتر مجاني» (50 نقطة) لـ أحمد؟",
  );
});

test("successText: without code", () => {
  const r: RedeemResult = { redemptionId: "r1", title: "لتر مجاني", pointsSpent: 50, balance: 70, hasCode: false };
  assert.equal(successText(r), "تم الصرف — الرصيد المتبقي 70 نقطة");
});

test("successText: with code adds app note", () => {
  const r: RedeemResult = { redemptionId: "r1", title: "لتر مجاني", pointsSpent: 50, balance: 70, hasCode: true };
  assert.equal(successText(r), "تم الصرف — الرصيد المتبقي 70 نقطة — الكود ظاهر الآن في تطبيق الزبون");
});

test("applyRedeem: balance 20 leaves no affordable rewards", () => {
  const rewards: RedeemableReward[] = [
    { tierId: "r50", title: "reward50", pointsRequired: 50, hasCode: false },
    { tierId: "r100", title: "reward100", pointsRequired: 100, hasCode: false },
  ];
  const match = {
    customerId: "c1", displayName: "أحمد", matchedBy: "card" as const,
    points: 120, rewards, query: "123",
  };
  const result = applyRedeem(match, {
    redemptionId: "x", title: "reward100", pointsSpent: 100, balance: 20, hasCode: false,
  });
  assert.equal(result.points, 20);
  assert.deepEqual(result.rewards, []);
});

test("applyRedeem: balance 70 keeps 50-point reward, drops 100-point", () => {
  const rewards: RedeemableReward[] = [
    { tierId: "r50", title: "reward50", pointsRequired: 50, hasCode: false },
    { tierId: "r100", title: "reward100", pointsRequired: 100, hasCode: false },
  ];
  const match = {
    customerId: "c1", displayName: "أحمد", matchedBy: "card" as const,
    points: 120, rewards, query: "123",
  };
  const result = applyRedeem(match, {
    redemptionId: "x", title: "reward50", pointsSpent: 50, balance: 70, hasCode: false,
  });
  assert.equal(result.points, 70);
  assert.equal(result.rewards.length, 1);
  assert.equal(result.rewards[0].tierId, "r50");
});

test("requestFor: null prev generates new id", () => {
  let calls = 0;
  const gen = () => { calls++; return "new-id"; };
  const result = requestFor(null, "t1", gen);
  assert.equal(calls, 1);
  assert.deepEqual(result, { tierId: "t1", id: "new-id" });
});

test("requestFor: same tierId reuses existing id without calling gen", () => {
  let calls = 0;
  const gen = () => { calls++; return "new-id"; };
  const result = requestFor({ tierId: "t1", id: "a" }, "t1", gen);
  assert.equal(calls, 0);
  assert.deepEqual(result, { tierId: "t1", id: "a" });
});

test("requestFor: different tierId generates fresh request", () => {
  let calls = 0;
  const gen = () => { calls++; return "fresh-id"; };
  const result = requestFor({ tierId: "t1", id: "a" }, "t2", gen);
  assert.equal(calls, 1);
  assert.deepEqual(result, { tierId: "t2", id: "fresh-id" });
});
