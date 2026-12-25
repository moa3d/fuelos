import { test } from "node:test";
import assert from "node:assert/strict";
import { saleStatusLabel, saleStatusTone } from "./sale-status.ts";

test("saleStatusLabel / saleStatusTone: the three sale_status values (matches the owner customers page's existing labels)", () => {
  assert.equal(saleStatusLabel("recorded"), "مسجّلة");
  assert.equal(saleStatusTone("recorded"), "success");
  assert.equal(saleStatusLabel("pending_approval"), "بانتظار موافقة");
  assert.equal(saleStatusTone("pending_approval"), "warning");
  assert.equal(saleStatusLabel("voided"), "ملغاة");
  assert.equal(saleStatusTone("voided"), "danger");
});

test("saleStatusLabel: an unrecognized status falls back to itself rather than throwing", () => {
  assert.equal(saleStatusLabel("something_new"), "something_new");
  assert.equal(saleStatusTone("something_new"), "warning");
});
