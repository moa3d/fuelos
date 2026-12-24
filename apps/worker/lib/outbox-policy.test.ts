import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alreadyApplied, backoffMs, canRetryOnReconnect, classifyFailure, errorCodeOf, GET_SESSION_TIMEOUT_RETRY_MS,
  isEligibleForReconnectClear, isNetworkFailure, nextRowToSend, parseDetail, sessionOutcome, type QueueRow,
} from "./outbox-policy.ts";

test("network, timeout and server errors are retried", () => {
  assert.equal(classifyFailure({ status: 0, message: "TypeError: Failed to fetch" }), "retry");
  assert.equal(classifyFailure({ status: 503 }), "retry");
  assert.equal(classifyFailure({ status: 429 }), "retry");
});

test("an expired session keeps the row and asks for sign-in", () => {
  assert.equal(classifyFailure({ status: 401, code: "PGRST301" }), "auth");
});

test("business rules and permissions stop the queue", () => {
  assert.equal(classifyFailure({ status: 400, code: "P0001", message: "FUELOS_PUMP_BUSY" }), "permanent");
  assert.equal(classifyFailure({ status: 403, code: "42501", message: "FUELOS_PERMISSION_DENIED" }), "permanent");
});

test("backoff doubles from 2 s and stops at 5 minutes", () => {
  assert.deepEqual([1, 2, 3, 4].map(backoffMs), [2_000, 4_000, 8_000, 16_000]);
  assert.equal(backoffMs(20), 300_000);
});

test("error code comes from the RPC message", () => {
  assert.equal(errorCodeOf({ status: 400, code: "P0001", message: "FUELOS_READING_BELOW_LAST" }), "FUELOS_READING_BELOW_LAST");
  assert.equal(errorCodeOf({ status: 403, code: "42501", message: "permission denied for table shifts" }), "FUELOS_PERMISSION_DENIED");
});

test("detail is parsed as JSON when it is an object", () => {
  assert.deepEqual(parseDetail('{"remaining": 1000, "possible_liters": 5.2}'), { remaining: 1000, possible_liters: 5.2 });
  assert.deepEqual(parseDetail("nozzle 1: 10 < last 20"), { detail: "nozzle 1: 10 < last 20" });
  assert.equal(parseDetail(null), undefined);
});

test("a submit replayed after its answer was lost counts as sent", () => {
  const f = { status: 400, code: "P0001", message: "FUELOS_BAD_SHIFT_TRANSITION", details: "submitted" };
  assert.equal(alreadyApplied("submit_shift", f), true);
  assert.equal(alreadyApplied("submit_shift", { ...f, details: "approved" }), true);
  assert.equal(alreadyApplied("submit_shift", { ...f, details: "open" }), false);
  assert.equal(alreadyApplied("record_sale", f), false);
  assert.equal(alreadyApplied("submit_shift", { status: 400, code: "P0001", message: "FUELOS_REASON_REQUIRED" }), false);
});

// ---------- reconnect: online/success must not bypass a server-error backoff ----------

const now = Date.parse("2026-12-24T12:00:00Z");

test("isNetworkFailure: status 0 only (network/timeout) — not a server status", () => {
  assert.equal(isNetworkFailure({ status: 0 }), true);
  assert.equal(isNetworkFailure({ status: 503 }), false);
  assert.equal(isNetworkFailure({ status: 429 }), false);
  assert.equal(isNetworkFailure({ status: 401 }), false);
});

test("nextRowToSend: order kept with several queued rows — a blocked row is never skipped", () => {
  const rows: QueueRow[] = [
    { seq: 1, status: "sent" },
    { seq: 2, status: "pending", nextAttemptAt: new Date(now + 60_000).toISOString(), lastFailureWasNetwork: true },
    { seq: 3, status: "pending" }, // ready, but must never jump ahead of row 2
  ];
  assert.equal(nextRowToSend(rows, now), undefined);
  // once row 2's wait is cleared, row 2 (not row 3) is next — FIFO order preserved
  const cleared = rows.map((r) => (r.seq === 2 ? { ...r, nextAttemptAt: undefined } : r));
  assert.equal(nextRowToSend(cleared, now)?.seq, 2);
});

// isEligibleForReconnectClear and canRetryOnReconnect are the exact two functions outbox.ts's
// tryEarlyRetry calls — canRetryOnReconnect as the cheap pre-check, isEligibleForReconnectClear as
// the live Dexie .filter() predicate inside the same transaction that clears nextAttemptAt. These
// tests exercise that real production logic directly, not a parallel model of it.

test("reconnect sends immediately after a long backoff (network failure)", () => {
  const row: QueueRow = { seq: 1, status: "pending", nextAttemptAt: new Date(now + 240_000).toISOString(), lastFailureWasNetwork: true };
  assert.equal(isEligibleForReconnectClear(row, now), true);
  assert.equal(nextRowToSend([row], now), undefined); // still well within its 4-minute backoff — before clearing
  const cleared = { ...row, nextAttemptAt: undefined };
  assert.equal(nextRowToSend([cleared], now)?.seq, 1); // ready now, not in 4 minutes — after clearing
});

test("5xx backoff is not cleared by a reconnect signal (not a network failure)", () => {
  const row: QueueRow = { seq: 1, status: "pending", nextAttemptAt: new Date(now + 240_000).toISOString(), lastFailureWasNetwork: false };
  assert.equal(isEligibleForReconnectClear(row, now), false);
});

test("an already-elapsed wait is not 'eligible' — nothing left to clear, so it can't spend the throttle", () => {
  const row: QueueRow = { seq: 1, status: "pending", nextAttemptAt: new Date(now - 1_000).toISOString(), lastFailureWasNetwork: true };
  assert.equal(isEligibleForReconnectClear(row, now), false);
});

test("'online' without internet does not loop: a repeat network failure re-arms its own (bigger) backoff, untouched by the next signal within 10 s", () => {
  assert.equal(canRetryOnReconnect(undefined, now), true); // first "online": allowed, row gets cleared
  // the cleared row is attempted, fails again (still offline), and re-arms with a bigger backoff than before
  const afterSecondFailure: QueueRow = { seq: 1, status: "pending", nextAttemptAt: new Date(now + 480_000).toISOString(), lastFailureWasNetwork: true };
  assert.equal(isEligibleForReconnectClear(afterSecondFailure, now + 1_000), true); // still eligible in principle
  assert.equal(canRetryOnReconnect(now, now + 1_000), false); // but throttled — no second early attempt, no loop
});

test("flapping online/offline respects the 10 s limit", () => {
  assert.equal(canRetryOnReconnect(now, now + 9_999), false);
  assert.equal(canRetryOnReconnect(now, now + 10_000), true);
});

test("success of another request (e.g. report_device_sync) is the identical check as 'online' — both call the same two functions", () => {
  // tryEarlyRetry has no notion of *why* it was called: notifyOnline() (the "online" handler) and the
  // success branches of send()/reportDevice() in outbox.ts all call the exact same tryEarlyRetry, which
  // is exactly canRetryOnReconnect + isEligibleForReconnectClear. There is no separate "success" path
  // to test — proving these two functions once proves every trigger that calls them.
  const row: QueueRow = { seq: 1, status: "pending", nextAttemptAt: new Date(now + 240_000).toISOString(), lastFailureWasNetwork: true };
  assert.equal(canRetryOnReconnect(undefined, now), true);
  assert.equal(isEligibleForReconnectClear(row, now), true);
});

test("getSession timeout reschedules in ~5 s instead of waiting for the next trigger", () => {
  assert.deepEqual(sessionOutcome(undefined, true), { ok: false, retryMs: GET_SESSION_TIMEOUT_RETRY_MS });
  assert.equal(GET_SESSION_TIMEOUT_RETRY_MS, 5_000);
});

test("sessionOutcome: a genuine signed-out resolution (not a timeout) schedules no retry", () => {
  assert.deepEqual(sessionOutcome({ session: null }, false), { ok: false });
});

test("sessionOutcome: a resolved session is used as-is", () => {
  assert.deepEqual(sessionOutcome({ session: { user: { id: "u1" } } }, false), { ok: true, userId: "u1" });
});

test("FUELOS_FEATURE_DISABLED and FUELOS_SALES_NOT_ENABLED are terminal business rejections", () => {
  // Same class as FUELOS_PERIOD_CLOSED: permanent, never retried
  assert.equal(classifyFailure({ status: 400, code: "P0001", message: "FUELOS_PERIOD_CLOSED" }), "permanent");
  assert.equal(classifyFailure({ status: 400, code: "P0001", message: "FUELOS_FEATURE_DISABLED" }), "permanent");
  assert.equal(classifyFailure({ status: 400, code: "P0001", message: "FUELOS_SALES_NOT_ENABLED" }), "permanent");
  // Not retried even if the response arrives with a 5xx status (e.g. feature check raises inside a transaction)
  assert.equal(classifyFailure({ status: 500, message: "FUELOS_FEATURE_DISABLED" }), "permanent");
  assert.equal(classifyFailure({ status: 500, message: "FUELOS_SALES_NOT_ENABLED" }), "permanent");
});
