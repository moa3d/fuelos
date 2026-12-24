import { test } from "node:test";
import assert from "node:assert/strict";
import { dataError } from "./errors.ts";
import { withTimeout, retryRead } from "./retry.ts";

// ---------- withTimeout ----------

test("withTimeout resolves when promise completes before timeout", async () => {
  const result = await withTimeout(Promise.resolve(42), 1000);
  assert.equal(result, 42);
});

test("withTimeout rejects with FUELOS_TIMEOUT when promise is too slow", async () => {
  const slow = new Promise<never>(() => { /* never resolves */ });
  await assert.rejects(
    () => withTimeout(slow, 10),
    (e: unknown) => {
      assert.ok(e instanceof Error, "expected an Error");
      assert.equal(e.message, "FUELOS_TIMEOUT");
      return true;
    },
  );
});

test("withTimeout passes through rejection from the original promise", async () => {
  const boom = Promise.reject(new Error("boom"));
  await assert.rejects(
    () => withTimeout(boom, 1000),
    (e: unknown) => { assert.ok(e instanceof Error && e.message === "boom"); return true; },
  );
});

// ---------- retryRead ----------

test("retryRead succeeds on first attempt without retrying", async () => {
  let calls = 0;
  const result = await retryRead(async () => { calls++; return 1; }, { retries: 1, delayMs: 0 });
  assert.equal(result, 1);
  assert.equal(calls, 1);
});

test("retryRead succeeds after one transient failure", async () => {
  let calls = 0;
  const result = await retryRead(async () => {
    calls++;
    if (calls === 1) throw new Error("network glitch");
    return 99;
  }, { retries: 1, delayMs: 0 });
  assert.equal(result, 99);
  assert.equal(calls, 2);
});

test("retryRead does not retry FUELOS_PERMISSION_DENIED", async () => {
  let calls = 0;
  await assert.rejects(
    () => retryRead(async () => {
      calls++;
      throw new Error("FUELOS_PERMISSION_DENIED");
    }, { retries: 3, delayMs: 0 }),
    (e: unknown) => { assert.ok(e instanceof Error && e.message === "FUELOS_PERMISSION_DENIED"); return true; },
  );
  assert.equal(calls, 1);
});

test("retryRead does not retry other FUELOS_* business errors", async () => {
  let calls = 0;
  await assert.rejects(
    () => retryRead(async () => {
      calls++;
      throw new Error("FUELOS_SHIFT_NOT_OPEN");
    }, { retries: 2, delayMs: 0 }),
  );
  assert.equal(calls, 1);
});

test("retryRead does not retry 4xx HTTP errors", async () => {
  let calls = 0;
  await assert.rejects(
    () => retryRead(async () => {
      calls++;
      const e = Object.assign(new Error("forbidden"), { status: 403 });
      throw e;
    }, { retries: 2, delayMs: 0 }),
  );
  assert.equal(calls, 1);
});

test("retryRead gives up after the specified number of retries", async () => {
  let calls = 0;
  await assert.rejects(
    () => retryRead(async () => {
      calls++;
      throw new Error("transient");
    }, { retries: 2, delayMs: 0 }),
    (e: unknown) => { assert.ok(e instanceof Error && e.message === "transient"); return true; },
  );
  assert.equal(calls, 3); // 1 initial + 2 retries
});

test("retryRead does not retry a dataError-wrapped 42501 permission error (code survives the throw)", async () => {
  let calls = 0;
  await assert.rejects(
    () => retryRead(async () => {
      calls++;
      throw dataError({ message: "permission denied for table stations", code: "42501" });
    }, { retries: 3, delayMs: 0 }),
  );
  assert.equal(calls, 1);
});

test("retryRead retries on FUELOS_TIMEOUT (timeout is a transient failure)", async () => {
  let calls = 0;
  const result = await retryRead(async () => {
    calls++;
    if (calls === 1) throw new Error("FUELOS_TIMEOUT");
    return "ok";
  }, { retries: 1, delayMs: 0 });
  assert.equal(result, "ok");
  assert.equal(calls, 2);
});
