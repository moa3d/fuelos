// Shared "keep retrying a failed background load" scheduler for worker error banners (station status,
// S1 reference data, PIN login roster) — NOT the offline sales outbox (lib/outbox.ts), which has its
// own, stricter rules. No DOM/React/timer globals are touched directly here: every side effect is
// injected via SchedulerPorts, so this file runs (and is fully tested) under plain `node --test`.
//
// Policy: while a load error is showing and is classified temporary (network/timeout/5xx/429), retry
// on a growing backoff — 5 s, 10 s, 20 s, then every 30 s — plus immediately on "online" and on the
// page becoming visible. No timer while hidden. Never more than one request in flight. A definitive
// refusal (temporary: false) is never auto-retried. A fresh error cycle restarts the ladder at 5 s.

const BACKOFF_MS = [5_000, 10_000, 20_000, 30_000];

/** The delay before the (step+1)-th automatic retry: 5 s, 10 s, 20 s, then 30 s repeating. */
export function nextDelayMs(step: number): number {
  return BACKOFF_MS[Math.min(step, BACKOFF_MS.length - 1)];
}

/**
 * Whether an HTTP status represents a temporary failure safe to auto-retry — network/timeout, 408,
 * 429, or 5xx — matching outbox-policy.ts's classifyFailure("retry") exactly, so the two places in
 * this codebase that decide "is this worth retrying" never disagree. Status 0 is what postgrest-js
 * actually resolves with for a network error or our own AbortSignal.timeout (confirmed against the
 * installed @supabase/postgrest-js — it never rejects the promise for these), so it must be included
 * here, not just 5xx/429: that was the exact gap that left the station-status banner permanently
 * stuck instead of recovering once connectivity returned.
 */
export function isTemporaryHttpStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

export type RetryState = {
  /** An error is currently being shown that this scheduler is responsible for. */
  active: boolean;
  /** Irrelevant when !active. true = network/timeout/5xx/429 (auto-retry); false = a definitive
   * refusal (device revoked, missing permission, …) — never auto-retried. */
  temporary: boolean;
  /** A request (background or manual) is currently in flight — never schedule or fire a second one. */
  loading: boolean;
};

/** Every side effect the scheduler needs, injected so tests can fake timers and DOM events. */
export type SchedulerPorts = {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
  isHidden: () => boolean;
  onOnline: (fn: () => void) => () => void;
  onVisible: (fn: () => void) => () => void;
  onHidden: (fn: () => void) => () => void;
};

export type RetryScheduler = { update: (state: RetryState) => void; dispose: () => void };

export function createRetryScheduler(retry: () => void, ports: SchedulerPorts): RetryScheduler {
  let step = 0;
  let wasRetryable = false;
  let timerId: unknown;
  let unsubs: (() => void)[] = [];
  let latest: RetryState = { active: false, temporary: false, loading: false };

  function clearTimerIfAny(): void {
    if (timerId !== undefined) {
      ports.clearTimer(timerId);
      timerId = undefined;
    }
  }

  function teardownListeners(): void {
    for (const off of unsubs) off();
    unsubs = [];
  }

  function attemptNow(): void {
    if (latest.loading) return; // single-flight: never start a second overlapping request
    clearTimerIfAny();
    retry();
  }

  function scheduleNext(): void {
    clearTimerIfAny();
    if (!latest.active || !latest.temporary || latest.loading) return;
    if (ports.isHidden()) return; // no timer while the page is hidden
    timerId = ports.setTimer(() => {
      step += 1;
      retry();
    }, nextDelayMs(step));
  }

  function update(state: RetryState): void {
    const curRetryable = state.active && state.temporary;
    if (curRetryable && !wasRetryable) step = 0; // a fresh error cycle restarts the ladder
    wasRetryable = curRetryable;
    latest = state;

    teardownListeners();
    clearTimerIfAny();
    if (!state.active || !state.temporary) return; // success, or a definitive refusal: nothing to do

    scheduleNext();
    unsubs = [
      ports.onOnline(attemptNow),
      ports.onVisible(attemptNow),
      ports.onHidden(clearTimerIfAny),
    ];
  }

  function dispose(): void {
    clearTimerIfAny();
    teardownListeners();
  }

  return { update, dispose };
}
