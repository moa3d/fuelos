import assert from "node:assert/strict";
import { test } from "node:test";
import { avatarInitial, displayName } from "./account-rules.ts";

test("avatarInitial", () => {
  assert.equal(avatarInitial("سعيد الأحمد", "user@example.com"), "س");
  assert.equal(avatarInitial(null, "user@example.com"), "U");
  assert.equal(avatarInitial("", "user@example.com"), "U");
  assert.equal(avatarInitial(null, ""), "؟");
  assert.equal(avatarInitial(null, null), "؟");
});

test("displayName", () => {
  assert.equal(displayName("سعيد"), "سعيد");
  assert.equal(displayName(null), "زبون");
  assert.equal(displayName(""), "زبون");
  assert.equal(displayName("  "), "زبون");
});
