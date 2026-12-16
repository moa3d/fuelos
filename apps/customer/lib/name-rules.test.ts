import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeName, nameError, needsName, safeNext } from "./name-rules.ts";

test("normalizeName trims and collapses spaces", () => {
  assert.equal(normalizeName("  معد   محمد  "), "معد محمد");
  assert.equal(normalizeName("\tأحمد\n"), "أحمد");
});
test("nameError", () => {
  assert.equal(nameError(""), "اكتب اسمك");
  assert.equal(nameError("   "), "اكتب اسمك");
  assert.equal(nameError("م"), "الاسم قصير جداً");
  assert.equal(nameError("مع"), null);
  assert.equal(nameError("أ".repeat(40)), null);
  assert.equal(nameError("أ".repeat(41)), "الاسم طويل جداً (40 حرفاً كحد أقصى)");
  assert.equal(nameError("  " + "أ".repeat(40) + "  "), null);
});
test("needsName", () => {
  assert.equal(needsName(null), true);
  assert.equal(needsName(undefined), true);
  assert.equal(needsName("  "), true);
  assert.equal(needsName("معد"), false);
});
test("safeNext keeps only internal paths", () => {
  assert.equal(safeNext(null), "/");
  assert.equal(safeNext("/account"), "/account");
  assert.equal(safeNext("/rewards?x=1"), "/rewards?x=1");
  assert.equal(safeNext("//evil.com"), "/");
  assert.equal(safeNext("https://evil.com"), "/");
  assert.equal(safeNext("/\\evil.com"), "/");
  assert.equal(safeNext("/name"), "/");
  assert.equal(safeNext("account"), "/");
});
