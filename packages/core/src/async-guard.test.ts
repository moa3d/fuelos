import { test } from "node:test";
import assert from "node:assert/strict";
import { latestResult, nextKeysetCursor } from "./async-guard.ts";

test("latestResult: a slow older request must never overwrite a newer one", () => {
  // request id=2 (e.g. a fresh period the user just switched to) finishes first...
  let shown = latestResult(undefined, { id: 2, value: "period-B" });
  assert.deepEqual(shown, { id: 2, value: "period-B" });
  // ...then request id=1 (the OLDER period, started earlier, just slow) finally arrives
  shown = latestResult(shown, { id: 1, value: "period-A" });
  assert.deepEqual(shown, { id: 2, value: "period-B" }, "the older answer must not replace the newer one");
});

test("latestResult: requests arriving in order just update normally", () => {
  let shown = latestResult(undefined, { id: 1, value: "A" });
  shown = latestResult(shown, { id: 2, value: "B" });
  assert.deepEqual(shown, { id: 2, value: "B" });
});

test("latestResult: a repeat of the current id is accepted (not treated as older) — the same request's later update wins", () => {
  const shown = latestResult({ id: 3, value: "x" }, { id: 3, value: "y" });
  assert.deepEqual(shown, { id: 3, value: "y" }, "only a strictly LOWER id is rejected; an equal id's later update must replace the shown one");
});

test("latestResult: one request's own sequence (dispatch 'loading', then its real result) must not get stuck on 'loading'", () => {
  // this is exactly how a loader uses it: the same id fires once for "loading", then again for the result
  let shown = latestResult(undefined, { id: 1, value: "loading" });
  shown = latestResult(shown, { id: 1, value: "ready" });
  assert.deepEqual(shown, { id: 1, value: "ready" }, "the result must win over its own earlier loading state");
});

test("nextKeysetCursor: taken from the last row of the current page", () => {
  const rows = [{ at: "2026-12-20T10:00:00Z", id: "s3" }, { at: "2026-12-20T09:00:00Z", id: "s2" }, { at: "2026-12-20T08:00:00Z", id: "s1" }];
  assert.deepEqual(nextKeysetCursor(rows), { beforeAt: "2026-12-20T08:00:00Z", beforeId: "s1" });
});

test("nextKeysetCursor: an empty page means there is nothing more to page through", () => {
  assert.equal(nextKeysetCursor([]), undefined);
});
