// Pure rules for the offline outbox (no imports, so `node --test` can run them directly).
// See .claude/skills/fuelos-offline-sync → "Retry policy".

/** What the Supabase client returned for a failed RPC. `status` 0 = the request never completed. */
export type RpcFailure = { status: number; code?: string; message?: string; details?: string | null };

/**
 * retry     — network error, timeout or server error: keep the row pending and back off.
 * auth      — the session expired and could not refresh: keep pending, ask the attendant to sign in.
 * permanent — business rule (P0001) or permission (42501): stop the queue at this row, show the message.
 */
export type FailureKind = "retry" | "auth" | "permanent";

/**
 * Terminal business codes that must never be retried even if the HTTP status looks like a server error.
 * A feature-disabled check can run inside a Postgres transaction; if it raises inside one the proxy may
 * wrap it in a 5xx.  Treat the message as the authoritative signal.
 */
const TERMINAL_FUELOS_MESSAGES = new Set([
  "FUELOS_PERIOD_CLOSED",
  "FUELOS_FEATURE_DISABLED",
  "FUELOS_SALES_NOT_ENABLED",
]);

export function classifyFailure(f: RpcFailure): FailureKind {
  if (f.message && TERMINAL_FUELOS_MESSAGES.has(f.message.trim())) return "permanent";
  if (f.status === 0 || f.status === 408 || f.status === 429 || f.status >= 500) return "retry";
  if (f.status === 401 || f.code === "PGRST301" || f.code === "PGRST303") return "auth";
  return "permanent";
}

/** submit_shift has no client id: a replay after a lost answer means the first attempt worked. */
export function alreadyApplied(rpc: string, f: RpcFailure): boolean {
  return rpc === "submit_shift" && f.message === "FUELOS_BAD_SHIFT_TRANSITION"
    && ["submitted", "approved", "rejected"].includes((f.details ?? "").trim());
}

/** 2 s, 4 s, 8 s … capped at 5 minutes. `attempts` counts the failures so far (1 = first failure). */
export function backoffMs(attempts: number): number {
  return Math.min(2_000 * 2 ** Math.max(0, attempts - 1), 300_000);
}

/** The FUELOS_* code of a failure (RPCs put it in the message), for the Arabic error map. */
export function errorCodeOf(f: RpcFailure): string {
  if (f.message?.startsWith("FUELOS_")) return f.message.trim();
  if (f.code === "42501") return "FUELOS_PERMISSION_DENIED";
  return f.code || "UNKNOWN";
}

/** RPC `detail` is either a JSON object (e.g. FUELOS_CREDIT_LIMIT) or plain text. */
export function parseDetail(details: string | null | undefined): Record<string, unknown> | undefined {
  if (!details) return undefined;
  try {
    const v: unknown = JSON.parse(details);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // plain text
  }
  return { detail: details };
}

// ---------- reconnect: "online" and other successes must unblock a network backoff, never a server one ----------

/** A failure never reached the server at all (status 0: our own timeout abort or a real network error) —
 * the only kind of failure that reconnecting can actually disprove. A 5xx/429 came FROM the server, so
 * reconnecting tells us nothing new about it; its backoff is left alone. */
export function isNetworkFailure(f: RpcFailure): boolean {
  return f.status === 0;
}

/** The slice of an outbox row that sendInOrder's queue decisions need — mirrors OutboxRow (db.ts)
 * without the Dexie-only fields, so the queue logic is testable without IndexedDB. */
export type QueueRow = {
  seq?: number;                    // optional to match OutboxRow exactly (undefined only before the first save)
  status: "pending" | "sent" | "failed_permanent" | "cancelled";
  nextAttemptAt?: string;
  lastFailureWasNetwork?: boolean;
};

/** A hand-verified MODEL of outbox.ts's sendInOrder loop (sendInOrder is not refactored to call this —
 * its FIFO logic is the single most safety-critical path in this file, so touching it is out of scope
 * here). Used only to document and test the FIFO/backoff *algorithm* in isolation: the first row (in
 * seq order) that is neither sent, cancelled, nor still waiting out a backoff, or undefined if the
 * queue is empty, finished, or the head row is stopped (failed_permanent) or still waiting. If
 * sendInOrder's loop ever changes, this model must be updated to match it by hand. */
export function nextRowToSend(rows: QueueRow[], nowMs: number): QueueRow | undefined {
  for (const row of rows) {
    if (row.status === "sent" || row.status === "cancelled") continue;
    if (row.status === "failed_permanent") return undefined;
    const wait = row.nextAttemptAt ? Date.parse(row.nextAttemptAt) - nowMs : 0;
    if (wait > 0) return undefined;
    return row;
  }
  return undefined;
}

/** At most one early retry per reconnect signal, and never more than one every minGapMs — a flapping
 * connection (repeated online/offline, or repeated unrelated successes) must not turn backoff into a
 * retry storm. Call this BEFORE opening a Dexie transaction — it needs no row data. */
export function canRetryOnReconnect(lastAtMs: number | undefined, nowMs: number, minGapMs = 10_000): boolean {
  return lastAtMs === undefined || nowMs - lastAtMs >= minGapMs;
}

/**
 * Whether a single row qualifies to have its wait cleared by a reconnect signal ("online" firing, or
 * any other request succeeding): pending, still actually waiting (not already elapsed), and its last
 * failure was network/timeout — never a 5xx/429, which came FROM the server and a reconnect signal
 * proves nothing about. outbox.ts calls this exact function as the live filter inside the same
 * transaction that clears nextAttemptAt, so the row state it checks is never stale by the time it
 * writes — there is no separate read-then-write window for a concurrent failure to land in.
 */
export function isEligibleForReconnectClear(row: QueueRow, nowMs: number): boolean {
  return row.status === "pending" && row.nextAttemptAt !== undefined
    && Date.parse(row.nextAttemptAt) > nowMs && row.lastFailureWasNetwork === true;
}

// ---------- run()'s getSession guard: a timeout must not silently wait for the next external trigger ----------

/** run() gives up on getSession() after this long and tries again on its own, rather than only on the
 * next online/focus/visibility/timer trigger. */
export const GET_SESSION_TIMEOUT_RETRY_MS = 5_000;

export type SessionOutcome = { ok: true; userId: string } | { ok: false; retryMs?: number };

/**
 * What run() does after awaiting getSession(): `rejected` is true only when the promise rejected
 * (the 5 s timeout, or any other failure to get an answer) — that case schedules its own retry. A
 * resolved "no session" (genuinely signed out) is a normal, different outcome: nothing to retry.
 */
export function sessionOutcome(
  data: { session: { user: { id: string } } | null } | undefined, rejected: boolean,
): SessionOutcome {
  if (rejected) return { ok: false, retryMs: GET_SESSION_TIMEOUT_RETRY_MS };
  const userId = data?.session?.user.id;
  return userId ? { ok: true, userId } : { ok: false };
}
