"use client";
// Thin React wrapper around retry-recovery.ts's pure scheduler — the scheduler itself holds the policy
// (backoff ladder, single-flight, hidden/visible/online handling) and is tested without React or the
// DOM; this file only wires it to real browser timers/events and the component's own render cycle.
import { useEffect, useRef } from "react";
import { createRetryScheduler, type RetryState } from "./retry-recovery";

const REAL_PORTS = {
  now: () => Date.now(),
  setTimer: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimer: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
  isHidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  onOnline: (fn: () => void) => {
    window.addEventListener("online", fn);
    return () => window.removeEventListener("online", fn);
  },
  onVisible: (fn: () => void) => {
    const handler = () => { if (document.visibilityState === "visible") fn(); };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  },
  onHidden: (fn: () => void) => {
    const handler = () => { if (document.visibilityState === "hidden") fn(); };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  },
};

/**
 * Keeps retrying `retry` in the background while `state.active && state.temporary`: 5 s, 10 s, 20 s,
 * then every 30 s, plus at once on "online" and on the page becoming visible. Paused while the page is
 * hidden. Never overlaps a request already in flight (`state.loading`). Stops entirely — no further
 * attempts — once `active` or `temporary` becomes false (the error cleared, or turned out permanent).
 *
 * `retry` must not itself cause a visible "loading" state change (no flicker during a background
 * attempt) and must not touch any state the component's own inputs depend on.
 */
export function useRecoveringRetry(state: RetryState, retry: () => void): void {
  const retryRef = useRef(retry);
  useEffect(() => { retryRef.current = retry; }); // keeps the latest `retry` without resetting the scheduler

  const schedulerRef = useRef<ReturnType<typeof createRetryScheduler> | undefined>(undefined);
  schedulerRef.current ??= createRetryScheduler(() => retryRef.current(), REAL_PORTS);

  useEffect(() => () => schedulerRef.current!.dispose(), []);

  const { active, temporary, loading } = state;
  useEffect(() => {
    schedulerRef.current!.update({ active, temporary, loading });
  }, [active, temporary, loading]);
}
