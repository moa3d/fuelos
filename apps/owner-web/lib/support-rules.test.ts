import assert from "node:assert/strict";
import { test } from "node:test";
import { PRIORITY_LABEL, STATUS_LABEL } from "./support-rules.ts";

test("PRIORITY_LABEL covers all priorities", () => {
  assert.equal(PRIORITY_LABEL.low, "منخفضة");
  assert.equal(PRIORITY_LABEL.medium, "متوسطة");
  assert.equal(PRIORITY_LABEL.high, "عالية");
});

test("STATUS_LABEL covers all statuses", () => {
  assert.equal(STATUS_LABEL.open, "مفتوحة");
  assert.equal(STATUS_LABEL.in_progress, "قيد المعالجة");
  assert.equal(STATUS_LABEL.resolved, "محلولة");
});
