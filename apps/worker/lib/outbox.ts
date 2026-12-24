// Offline outbox: every write (open_shift, record_sale, submit_shift) is saved on the device first,
// then sent in FIFO order, one at a time, with the session of the attendant who created it.
// Rules: .claude/skills/fuelos-offline-sync. Never delete a row.
import { withTimeout } from "@fuelos/core";
import { db, type OutboxRow, type OutboxRpc } from "./db";
import {
  alreadyApplied, backoffMs, canRetryOnReconnect, classifyFailure, errorCodeOf, isEligibleForReconnectClear,
  isNetworkFailure, parseDetail, sessionOutcome,
} from "./outbox-policy";
import { supabase } from "./supabase";

const RPC_TIMEOUT_MS = 15_000;
const RECONNECT_MIN_GAP_MS = 10_000;

/** Too many operations waiting: new sales are blocked until the device syncs. */
export class OutboxFullError extends Error {
  constructor(readonly limit: number) {
    super("outbox full");
  }
}

export function newOutboxRow(
  userId: string, rpc: OutboxRpc, id: string, params: Record<string, unknown>, meta?: Record<string, string>,
): OutboxRow {
  return { id, userId, rpc, params, meta, createdAt: new Date().toISOString(), attempts: 0, status: "pending" };
}

/** Rows not yet accepted by the server (pending, or stopped on an error). */
export async function unsentCount(userId: string): Promise<number> {
  return db.outbox.where("userId").equals(userId)
    .filter((r) => r.status === "pending" || r.status === "failed_permanent").count();
}

/** Throws OutboxFullError at the station limit (stations.offline_max_ops). Call inside the write transaction. */
export async function assertRoom(userId: string, limit: number): Promise<void> {
  if ((await unsentCount(userId)) >= limit) throw new OutboxFullError(limit);
}

// ---------- engine status (for the Sync Indicator) ----------
export type EngineStatus = { syncing: boolean; needsSignIn: boolean };
let status: EngineStatus = { syncing: false, needsSignIn: false };
const listeners = new Set<() => void>();

export function getEngineStatus(): EngineStatus {
  return status;
}
export function subscribeEngine(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setStatus(patch: Partial<EngineStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

// ---------- sending ----------
let running: Promise<void> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleRetry(ms: number) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void syncNow(), ms);
}

/** Sends the signed-in attendant's pending rows. Safe to call often: only one run at a time. */
export function syncNow(): Promise<void> {
  running ??= run().finally(() => { running = null; });
  return running;
}

// ---------- reconnect: "online" is one signal; any other request succeeding while a row still
// waits on a network backoff is just as good a signal — both go through the same throttled check ----------
let lastReconnectRetryAt: number | undefined;

/** Call on the "online" event, and await it before the normal kick: if any pending row is only
 * waiting out a network/timeout backoff (never a server error), clear that wait so the kick that
 * follows sees it as ready instead of racing a stale snapshot. Throttled (canRetryOnReconnect) so a
 * flapping connection can never turn this into a retry storm. Returns whether anything was cleared —
 * callers that don't need to await (the send()/reportDevice() success paths) just ignore it. */
export function notifyOnline(): Promise<boolean> {
  return tryEarlyRetry();
}

async function tryEarlyRetry(): Promise<boolean> {
  if (!canRetryOnReconnect(lastReconnectRetryAt, Date.now(), RECONNECT_MIN_GAP_MS)) return false;
  // The filter runs inside this one read-write transaction, against each row's state AT THAT MOMENT —
  // IndexedDB serializes readwrite transactions on the same store, so a failure landing concurrently
  // (e.g. a 5xx reclassifying this same row) can never be silently overwritten by a stale clear: either
  // it commits first and the filter sees the fresh server backoff and skips the row, or this transaction
  // runs first and the other failure's write simply supersedes nextAttemptAt afterwards.
  let cleared = 0;
  await db.transaction("rw", db.outbox, async () => {
    const now = Date.now();
    await db.outbox.where("status").equals("pending")
      .filter((r) => isEligibleForReconnectClear(r, now))
      .modify((r) => { r.nextAttemptAt = undefined; cleared++; });
  });
  if (cleared === 0) return false;
  lastReconnectRetryAt = Date.now();
  kickSoon();
  return true;
}

/** Retries right away, but never lets the retry be silently absorbed by a run already in flight:
 * scheduleRetry(0) alone would just have its timer fire into syncNow()'s running-guard, which returns
 * the ALREADY-in-flight run (started from a snapshot taken before this clear) without starting a fresh
 * one. Chaining onto that run's completion guarantees the next run re-reads the now-cleared row. */
function kickSoon(): void {
  if (running) void running.then(() => void syncNow());
  else scheduleRetry(0);
}

async function run(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  let rejected = false;
  const sessionData = await withTimeout(supabase().auth.getSession(), 5_000)
    .then((r) => r.data)
    .catch(() => { rejected = true; return undefined; });
  const outcome = sessionOutcome(sessionData, rejected);
  if (!outcome.ok) {
    // a timeout (or any other rejection) means we never got an answer — try again on our own soon
    // rather than silently waiting for the next online/focus/visibility/timer trigger
    if (outcome.retryMs) scheduleRetry(outcome.retryMs);
    return;
  }
  const userId = outcome.userId;

  const rows = await db.outbox.where("userId").equals(userId).sortBy("seq");
  if (rows.some((r) => r.status === "pending")) {
    setStatus({ syncing: true });
    try {
      await sendInOrder(rows);
    } finally {
      setStatus({ syncing: false });
    }
  }
  await reportDevice();
}

async function sendInOrder(rows: OutboxRow[]): Promise<void> {
  for (const row of rows) {
    if (row.status === "sent" || row.status === "cancelled") continue;
    if (row.status === "failed_permanent") return;              // the queue stops at this row
    const wait = row.nextAttemptAt ? Date.parse(row.nextAttemptAt) - Date.now() : 0;
    if (wait > 0) return scheduleRetry(wait);
    if (!(await send(row))) return;                             // later rows depend on this one
  }
  setStatus({ needsSignIn: false });
}

// ---------- device report (devices.pending_ops / last_sync_at, so the owner can spot a stuck device) ----------
let lastReport: { pending: number; at: number } | undefined;
const REPORT_EVERY_MS = 5 * 60_000;

async function reportDevice(): Promise<void> {
  try {
    const device = await db.device.get("current");
    if (!device) return;
    // every attendant's unsent rows on this device
    const pending = await db.outbox.filter((r) => r.status === "pending" || r.status === "failed_permanent").count();
    const now = Date.now();
    // While something is only waiting on a network backoff, send() can't help it (FIFO blocks the
    // whole queue behind it) and "online" may not fire for a while yet — so this is retested on the
    // same short cadence as the reconnect throttle instead of the usual 5 minutes, giving a genuine
    // connectivity check a real chance to succeed and unblock the row via tryEarlyRetry() below.
    const blockedOnNetwork = await db.outbox.where("status").equals("pending")
      .filter((r) => isEligibleForReconnectClear(r, now)).count() > 0;
    const throttleMs = blockedOnNetwork ? RECONNECT_MIN_GAP_MS : REPORT_EVERY_MS;
    if (lastReport && lastReport.pending === pending && now - lastReport.at < throttleMs) return;
    const { error } = await supabase()
      .rpc("report_device_sync", { p_device: device.deviceId, p_pending: pending })
      .abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS));
    if (!error) {
      lastReport = { pending, at: Date.now() };
      // this succeeded too — if a row is still only waiting on a network backoff, that's proof enough
      void tryEarlyRetry();
    }
  } catch {
    // best effort: never blocks the outbox
  }
}

/** Returns true when the row was accepted (or replayed) by the server. */
async function send(row: OutboxRow): Promise<boolean> {
  const key = row.seq!;
  let res;
  try {
    res = await supabase().rpc(row.rpc, row.params).abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS));
  } catch (e) {
    res = { data: null, error: { message: String(e), code: "", details: "", hint: "" }, status: 0 };  // treat as network
  }
  const { data, error, status: http } = res;

  const failure = error ? { status: http, code: error.code, message: error.message, details: error.details } : undefined;
  if (!failure || alreadyApplied(row.rpc, failure)) {
    await db.outbox.update(key, {
      status: "sent", sentAt: new Date().toISOString(),
      result: data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined,
      nextAttemptAt: undefined, lastError: undefined, lastErrorCode: undefined, lastErrorDetail: undefined,
      lastFailureWasNetwork: undefined,
    });
    // this request reached the server — proof of connectivity, just like "online" firing
    void tryEarlyRetry();
    return true;
  }

  const attempts = row.attempts + 1;
  switch (classifyFailure(failure)) {
    case "permanent":
      await db.outbox.update(key, {
        status: "failed_permanent", attempts, lastError: failure.message,
        lastErrorCode: errorCodeOf(failure), lastErrorDetail: parseDetail(failure.details),
      });
      return false;
    case "auth":
      await db.outbox.update(key, { attempts, lastError: failure.message });
      setStatus({ needsSignIn: true });
      return false;
    case "retry": {
      const delay = backoffMs(attempts);
      await db.outbox.update(key, {
        attempts, lastError: failure.message, nextAttemptAt: new Date(Date.now() + delay).toISOString(),
        lastFailureWasNetwork: isNetworkFailure(failure),
      });
      scheduleRetry(delay);
      return false;
    }
  }
}

/** A refused open_shift has fills queued behind it: only the manager can sort that out. */
export class SalesQueuedError extends Error {
  constructor() {
    super("sales queued behind the refused row");
  }
}

/**
 * A refused row changed nothing on the server (the RPC rolled back), so the attendant may redo it.
 * The refused row and every later row of the same shift are kept, marked cancelled, and the local
 * shift is fixed by `fixLocal` in the same transaction:
 *  - refused open_shift  → the local shift is removed, S1 starts again;
 *  - refused submit_shift → the local shift is open again, the close wizard starts again.
 * A refused switch_pump is NOT redone here: a pump taken by a colleague offline is a manager task (spec §7).
 */
export async function redoRefused(userId: string, rowId: string, fixLocal: () => Promise<void>): Promise<void> {
  await db.transaction("rw", db.outbox, db.shift, async () => {
    const row = await db.outbox.where("id").equals(rowId).first();
    if (!row || row.userId !== userId || row.status !== "failed_permanent" || row.rpc === "switch_pump" || row.rpc === "record_sale") {
      throw new Error("this row cannot be redone");
    }
    const shiftId = (row.params.p_shift_id ?? row.params.p_shift) as string;
    const now = new Date().toISOString();
    const later = await db.outbox.where("userId").equals(userId)
      .filter((r) => r.seq! >= row.seq! && r.status !== "sent" && r.status !== "cancelled"
        && (r.params.p_shift_id ?? r.params.p_shift) === shiftId)
      .toArray();
    // fills are the proof of a sale: never cancel them on the device, even behind a refused open
    if (later.some((r) => r.rpc === "record_sale")) throw new SalesQueuedError();
    for (const r of later) await db.outbox.update(r.seq!, { status: "cancelled", cancelledAt: now });
    await fixLocal();
  });
}
