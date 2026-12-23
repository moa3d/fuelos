import { test } from "node:test";
import assert from "node:assert/strict";
import { statusOf } from "./health.ts";

test("statusOf returns ok when both checks pass", () => {
  assert.equal(
    statusOf({ db: { ok: true, latencyMs: 5 }, auth: { ok: true, latencyMs: 3 } }),
    "ok",
  );
});

test("statusOf returns degraded when auth fails", () => {
  assert.equal(
    statusOf({ db: { ok: true, latencyMs: 5 }, auth: { ok: false, latencyMs: 3000 } }),
    "degraded",
  );
});

test("statusOf returns down when db fails", () => {
  assert.equal(
    statusOf({ db: { ok: false, latencyMs: 3000 }, auth: { ok: true, latencyMs: 3 } }),
    "down",
  );
});
