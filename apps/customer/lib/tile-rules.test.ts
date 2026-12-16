import assert from "node:assert/strict";
import { test } from "node:test";
import { shortFuelLabel, fuelColor, tilePriceState, crowdWord, tileMetaLine } from "./tile-rules.ts";

test("shortFuelLabel keeps the octane number, else the name", () => {
  assert.equal(shortFuelLabel("بنزين 90"), "90");
  assert.equal(shortFuelLabel("بنزين 95"), "95");
  assert.equal(shortFuelLabel("ديزل"), "ديزل");
  assert.equal(shortFuelLabel("  مازوت "), "مازوت");
});
test("fuelColor", () => {
  assert.equal(fuelColor("بنزين 90"), "#10B981");
  assert.equal(fuelColor("بنزين 95"), "#0284C7");
  assert.equal(fuelColor("ديزل"), "#15394F");
  assert.equal(fuelColor("مازوت"), "#15394F");
  assert.equal(fuelColor("غاز"), "#94A3B8");
});
test("tilePriceState", () => {
  assert.equal(tilePriceState({ price: "140", availability: "available" }), "price");
  assert.equal(tilePriceState({ price: "140", availability: null }), "price");
  assert.equal(tilePriceState({ price: "145", availability: "limited" }), "limited");
  assert.equal(tilePriceState({ price: "145", availability: "unavailable" }), "out");
  assert.equal(tilePriceState({ price: null, availability: "available" }), "none");
});
test("crowdWord", () => {
  assert.equal(crowdWord("medium"), "زحمة متوسطة");
  assert.equal(crowdWord("high"), "زحمة شديدة");
  assert.equal(crowdWord("none"), null);
  assert.equal(crowdWord(null), null);
});
test("tileMetaLine joins only what exists", () => {
  assert.equal(tileMetaLine("≈ 1.4 كم", "medium"), "≈ 1.4 كم · زحمة متوسطة");
  assert.equal(tileMetaLine("≈ 1.4 كم", null), "≈ 1.4 كم");
  assert.equal(tileMetaLine(undefined, "high"), "زحمة شديدة");
  assert.equal(tileMetaLine(undefined, null), null);
});
