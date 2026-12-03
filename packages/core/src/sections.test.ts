import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSections, canEnable, applyToggle, dependentsOn, SECTION_LABEL, STATION_SECTIONS } from "./sections.ts";

test("normalizeSections keeps known keys in canonical order without duplicates", () => {
  assert.deepEqual(normalizeSections(["loyalty", "sales", "bogus", "sales"]), ["sales", "loyalty"]);
});

test("canEnable blocks dependents while sales is absent", () => {
  assert.equal(canEnable(["publish"], "accounting"), false);
  assert.equal(canEnable(["sales"], "accounting"), true);
  assert.equal(canEnable([], "publish"), true);
});

test("applyToggle", () => {
  assert.deepEqual(applyToggle(["sales", "debts", "reports"], "sales", false), []);
  assert.deepEqual(applyToggle(["publish"], "debts", true), ["publish"]);
  assert.deepEqual(applyToggle(["sales"], "debts", true), ["sales", "debts"]);
});

test("dependentsOn", () => {
  assert.deepEqual(dependentsOn(["sales", "debts"]), ["debts"]);
});

test("every section has a label", () => {
  for (const k of [...STATION_SECTIONS, "multi_station" as const]) assert.ok(SECTION_LABEL[k]);
});
