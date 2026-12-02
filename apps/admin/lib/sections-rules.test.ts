import assert from "node:assert/strict";
import { test } from "node:test";
import { describeChange } from "./sections-rules.ts";

test("describeChange: computes turnedOn and turnedOff", () => {
  assert.deepEqual(
    describeChange(["sales", "debts"], ["sales", "publish"]),
    { turnedOn: ["publish"], turnedOff: ["debts"] },
  );
});

test("describeChange: identical sets give two empty arrays", () => {
  assert.deepEqual(
    describeChange(["sales", "reports"], ["sales", "reports"]),
    { turnedOn: [], turnedOff: [] },
  );
});
