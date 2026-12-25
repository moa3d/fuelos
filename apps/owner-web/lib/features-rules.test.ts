import assert from "node:assert/strict";
import { test } from "node:test";
import { featureGate, sectionForPath, type FeatureState } from "./features-rules.ts";

// ---- sectionForPath ----

test("sectionForPath: /sales → sales", () => {
  assert.equal(sectionForPath("/sales"), "sales");
});

test("sectionForPath: /sales/abc → sales", () => {
  assert.equal(sectionForPath("/sales/abc"), "sales");
});

test("sectionForPath: /approvals → sales", () => {
  assert.equal(sectionForPath("/approvals"), "sales");
});

test("sectionForPath: /tanks → inventory", () => {
  assert.equal(sectionForPath("/tanks"), "inventory");
});

test("sectionForPath: /prices → [publish, sales]", () => {
  assert.deepEqual(sectionForPath("/prices"), ["publish", "sales"]);
});

test("sectionForPath: /ledger → accounting", () => {
  assert.equal(sectionForPath("/ledger"), "accounting");
});

test("sectionForPath: /expenses → accounting", () => {
  assert.equal(sectionForPath("/expenses"), "accounting");
});

test("sectionForPath: /customers → debts", () => {
  assert.equal(sectionForPath("/customers"), "debts");
});

test("sectionForPath: /reports → reports", () => {
  assert.equal(sectionForPath("/reports"), "reports");
});

test("sectionForPath: /dashboard → null", () => {
  assert.equal(sectionForPath("/dashboard"), null);
});

test("sectionForPath: /complaints → null", () => {
  assert.equal(sectionForPath("/complaints"), null);
});

test("sectionForPath: /settings → null", () => {
  assert.equal(sectionForPath("/settings"), null);
});

test("sectionForPath: /salesforce → null (whole-segment match only)", () => {
  assert.equal(sectionForPath("/salesforce"), null);
});

test("sectionForPath: /support → null (always available)", () => {
  assert.equal(sectionForPath("/support"), null);
});

test("sectionForPath: /stations → null (the all-stations page ignores the current station's gates)", () => {
  assert.equal(sectionForPath("/stations"), null);
});

// ---- featureGate ----

const readyS1: FeatureState = {
  stationId: "s1",
  status: "ready",
  features: new Set(["publish"]),
};

const errorS1: FeatureState = {
  stationId: "s1",
  status: "error",
};

test("featureGate: ready s1 {publish} — asking sales → locked", () => {
  assert.equal(featureGate(readyS1, "s1", "sales"), "locked");
});

test("featureGate: ready s1 {publish} — asking publish → open", () => {
  assert.equal(featureGate(readyS1, "s1", "publish"), "open");
});

test("featureGate: ready s1 — asking null → open", () => {
  assert.equal(featureGate(readyS1, "s1", null), "open");
});

test("featureGate: ready s1 {publish} — asking [publish, sales] → open (either)", () => {
  assert.equal(featureGate(readyS1, "s1", ["publish", "sales"]), "open");
});

test("featureGate: ready s1 {publish} — asking [sales, inventory] → locked (neither)", () => {
  assert.equal(featureGate(readyS1, "s1", ["sales", "inventory"]), "locked");
});

test("featureGate: ready for s1 but asked about s2 → loading", () => {
  assert.equal(featureGate(readyS1, "s2", "sales"), "loading");
});

test("featureGate: null state with a section → loading", () => {
  assert.equal(featureGate(null, "s1", "sales"), "loading");
});

test("featureGate: null state with null section → open", () => {
  assert.equal(featureGate(null, "s1", null), "open");
});

test("featureGate: error state s1 with a section → error", () => {
  assert.equal(featureGate(errorS1, "s1", "sales"), "error");
});
