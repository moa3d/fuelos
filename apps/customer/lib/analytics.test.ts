import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import { ANALYTICS_EVENTS, analyticsEnabled } from "./analytics.ts";

describe("analyticsEnabled", () => {
  test("false when undefined", () => assert.equal(analyticsEnabled(undefined), false));
  test("false when empty string", () => assert.equal(analyticsEnabled(""), false));
  test("true when valid phc_ key", () => assert.equal(analyticsEnabled("phc_abc123"), true));
  test("false when no phc_ prefix", () => assert.equal(analyticsEnabled("not-a-key"), false));
});

describe("ANALYTICS_EVENTS", () => {
  test("all entries are unique", () => assert.equal(new Set(ANALYTICS_EVENTS).size, ANALYTICS_EVENTS.length));
  test("all entries are snake_case", () => {
    for (const e of ANALYTICS_EVENTS) assert.match(e, /^[a-z]+(_[a-z]+)*$/);
  });
  test("exactly 9 events", () => assert.equal(ANALYTICS_EVENTS.length, 9));
});
