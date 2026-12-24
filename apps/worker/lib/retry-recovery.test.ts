import assert from "node:assert/strict";
import { test } from "node:test";
import { createRetryScheduler, nextDelayMs, type SchedulerPorts } from "./retry-recovery.ts";

/** Fake ports: timers are recorded, not real — tests fire them by calling the recorded fn directly.
 * online/visible/hidden "events" are likewise just captured callbacks the test invokes manually. */
function fakePorts() {
  const timers: { id: number; fn: () => void; ms: number }[] = [];
  let nextId = 1;
  let hidden = false;
  let onlineFn: (() => void) | undefined;
  let visibleFn: (() => void) | undefined;
  let hiddenFn: (() => void) | undefined;
  let onlineSubs = 0, visibleSubs = 0, hiddenSubs = 0;

  const ports: SchedulerPorts = {
    now: () => 0,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, fn, ms });
      return id;
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    isHidden: () => hidden,
    onOnline: (fn) => { onlineFn = fn; onlineSubs++; return () => { onlineFn = undefined; onlineSubs--; }; },
    onVisible: (fn) => { visibleFn = fn; visibleSubs++; return () => { visibleFn = undefined; visibleSubs--; }; },
    onHidden: (fn) => { hiddenFn = fn; hiddenSubs++; return () => { hiddenFn = undefined; hiddenSubs--; }; },
  };

  return {
    ports, timers,
    fireOnline: () => onlineFn?.(),
    fireVisible: () => visibleFn?.(),
    fireHidden: () => hiddenFn?.(),
    setHidden: (v: boolean) => { hidden = v; },
    subs: () => ({ online: onlineSubs, visible: visibleSubs, hidden: hiddenSubs }),
  };
}

test("backoff ladder: 5s, 10s, 20s, then 30s repeating", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(nextDelayMs), [5_000, 10_000, 20_000, 30_000, 30_000, 30_000]);
});

test("recovers after several failed retries, following the ladder", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers.length, 1);
  assert.equal(f.timers[0].ms, 5_000);

  // step 1: the scheduled timer fires -> retry() called, component goes "loading"
  f.timers[0].fn();
  assert.deepEqual(calls, [0]);
  s.update({ active: true, temporary: true, loading: true }); // in flight: no timer while loading
  assert.equal(f.timers.length, 0);

  // step 2: attempt finishes, still failing (temporary) -> next ladder step (10s)
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 10_000);
  f.timers[0].fn();
  assert.deepEqual(calls, [0, 1]);
  s.update({ active: true, temporary: true, loading: true });
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 20_000); // step 3

  f.timers[0].fn();
  s.update({ active: true, temporary: true, loading: true });
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 30_000); // step 4 — ladder caps here

  f.timers[0].fn();
  s.update({ active: true, temporary: true, loading: true });

  // finally recovers: success clears active/temporary
  s.update({ active: false, temporary: false, loading: false });
  assert.equal(f.timers.length, 0);
  assert.deepEqual(calls, [0, 1, 2, 3]);
});

test("recovers when navigator.onLine never changes — the timer ladder alone delivers recovery", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  s.update({ active: true, temporary: true, loading: false });
  f.timers[0].fn(); // 5s elapses on its own, no online event ever fired
  assert.equal(calls.length, 1);
  s.update({ active: true, temporary: true, loading: true });
  s.update({ active: false, temporary: false, loading: false }); // that one retry succeeded
  assert.equal(f.timers.length, 0);
});

test("no retry on a definitive refusal — nothing is scheduled, online/visible are ignored", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  s.update({ active: true, temporary: false, loading: false });
  assert.equal(f.timers.length, 0);
  f.fireOnline();
  f.fireVisible();
  assert.equal(calls.length, 0, "a permanent failure must never be retried automatically");
});

test("no timer while hidden; becoming visible retries immediately", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  f.setHidden(true);
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers.length, 0, "no timer should be armed while hidden");

  f.fireVisible(); // the page becomes visible again
  assert.equal(calls.length, 1, "becoming visible retries at once");
});

test("becoming hidden clears a pending timer", () => {
  const f = fakePorts();
  const s = createRetryScheduler(() => undefined, f.ports);

  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers.length, 1);
  f.fireHidden();
  assert.equal(f.timers.length, 0, "the pending timer must be cleared once the page is hidden");
});

test("'online' retries at once, overriding whatever delay is still pending", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 5_000); // a wait is pending — its exact value doesn't matter for this test
  f.fireOnline();
  assert.equal(calls.length, 1, "online retries immediately, not after the pending delay");
});

test("no timers or listeners after unmount (dispose)", () => {
  const f = fakePorts();
  const s = createRetryScheduler(() => undefined, f.ports);

  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers.length, 1);
  assert.deepEqual(f.subs(), { online: 1, visible: 1, hidden: 1 });

  s.dispose();
  assert.equal(f.timers.length, 0, "dispose must clear any pending timer");
  assert.deepEqual(f.subs(), { online: 0, visible: 0, hidden: 0 }, "dispose must remove every listener");
});

test("no overlapping requests: already loading means no timer and online/visible are no-ops", () => {
  const calls: number[] = [];
  const f = fakePorts();
  const s = createRetryScheduler(() => calls.push(calls.length), f.ports);

  s.update({ active: true, temporary: true, loading: true }); // a request is already in flight
  assert.equal(f.timers.length, 0, "never schedule a timer while a request is already in flight");
  f.fireOnline();
  f.fireVisible();
  assert.equal(calls.length, 0, "online/visible must not start a second overlapping request");
});

test("a fresh retryable cycle restarts the ladder at 5 s, even after a long previous backoff", () => {
  const f = fakePorts();
  const s = createRetryScheduler(() => undefined, f.ports);

  s.update({ active: true, temporary: true, loading: false });
  f.timers[0].fn();
  s.update({ active: true, temporary: true, loading: true });
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 10_000); // mid-ladder

  // this failure resolves (success), then a brand new, unrelated failure appears later
  s.update({ active: false, temporary: false, loading: false });
  s.update({ active: true, temporary: true, loading: false });
  assert.equal(f.timers[0].ms, 5_000, "a new error cycle starts the ladder over, not where the old one left off");
});
