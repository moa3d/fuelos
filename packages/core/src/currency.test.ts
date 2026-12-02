import { test } from "node:test";
import assert from "node:assert/strict";
import { currencyLabel } from "./currency.ts";

test("currencyLabel", () => {
  assert.equal(currencyLabel("USD"), "$");
  assert.equal(currencyLabel("SYP"), "ل.س");
  assert.equal(currencyLabel("EUR"), "EUR");
});
