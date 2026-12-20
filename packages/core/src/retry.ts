// withTimeout: wraps a promise with a timeout that rejects with FUELOS_TIMEOUT.
// retryRead: retries a read-only operation on transient failures.
// NEVER use retryRead for writes — idempotency is not guaranteed for mutations.
import { isKnownError } from "./errors.ts";

/** Races the promise against a timeout; rejects with new Error("FUELOS_TIMEOUT") if the timeout fires first. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timerId: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error("FUELOS_TIMEOUT")), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timerId!));
}

/** Returns true when the error is a transient failure safe to retry (not a FUELOS_* business error, not 4xx). */
function shouldRetry(e: unknown): boolean {
  if (e instanceof Error) {
    // FUELOS_TIMEOUT is thrown by withTimeout — that IS retryable (not in messages map)
    if (isKnownError(e.message)) return false;
  }
  if (e !== null && typeof e === "object") {
    const obj = e as Record<string, unknown>;
    // Supabase/PostgREST error codes embedded in an object
    if (typeof obj.code === "string" && isKnownError(obj.code)) return false;
    // HTTP 4xx errors — not transient
    const status = typeof obj.status === "number" ? obj.status : undefined;
    if (status !== undefined && status >= 400 && status < 500) return false;
  }
  return true;
}

/**
 * Wraps a read-only fetch function with one (or more) retries on transient failures.
 * @param fn   - The fetch to run; called on each attempt.
 * @param opts - `retries` (default 1) and `delayMs` (default 2000).
 *
 * Does NOT retry FUELOS_* business errors or HTTP 4xx responses.
 */
export async function retryRead<T>(
  fn: () => Promise<T>,
  { retries = 1, delayMs = 2000 }: { retries?: number; delayMs?: number } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!shouldRetry(e) || attempt >= retries) throw e;
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
