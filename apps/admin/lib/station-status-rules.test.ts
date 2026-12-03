import assert from "node:assert/strict";
import { test } from "node:test";
import { STATION_STATUS_LABEL, statusAction, statusReadinessItems } from "./station-status-rules.ts";
import type { ReadinessData } from "./equipment-rules.ts";

test("STATION_STATUS_LABEL: all three statuses", () => {
  assert.equal(STATION_STATUS_LABEL.setup, "قيد الإعداد");
  assert.equal(STATION_STATUS_LABEL.active, "مفعّلة");
  assert.equal(STATION_STATUS_LABEL.suspended, "موقوفة");
});

test("statusAction: setup → active", () => {
  const a = statusAction("setup");
  assert.equal(a.next, "active");
  assert.equal(a.variant, "action");
});

test("statusAction: active → suspended", () => {
  const a = statusAction("active");
  assert.equal(a.next, "suspended");
  assert.equal(a.variant, "danger");
});

test("statusAction: suspended → active", () => {
  const a = statusAction("suspended");
  assert.equal(a.next, "active");
  assert.equal(a.variant, "action");
});

const BASE: ReadinessData = {
  station_status: "setup", products: 0, tanks: 0, pumps: 0, nozzles: 0,
  prices_set: 0, owner_signed_in: false, attendants: 0, attendants_with_pin: 0,
  devices: 0, subscription: false, first_shift_at: null,
};

test("statusReadinessItems: all false when nothing set up", () => {
  const items = statusReadinessItems(BASE);
  assert.equal(items.length, 5);
  assert.ok(items.every((i) => !i.done));
});

test("statusReadinessItems: all true when fully set up", () => {
  const full: ReadinessData = { ...BASE, products: 3, tanks: 3, pumps: 4, nozzles: 8, prices_set: 3, owner_signed_in: true, subscription: true };
  const items = statusReadinessItems(full);
  assert.ok(items.every((i) => i.done));
});
