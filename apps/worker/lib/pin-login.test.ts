import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRosterRaw } from "./pin-login-parse.ts";

const baseRaw = {
  station: { id: "s1", name: "محطة النور" },
  members: [{ user_id: "u1", display_name: "أحمد", role: "attendant" as const }],
};

test("parseRosterRaw maps sales_enabled:false → salesEnabled:false", () => {
  const result = parseRosterRaw({ ...baseRaw, sales_enabled: false });
  assert.equal(result.salesEnabled, false);
  assert.equal(result.station.id, "s1");
  assert.equal(result.members.length, 1);
});

test("parseRosterRaw maps sales_enabled:true → salesEnabled:true", () => {
  const result = parseRosterRaw({ ...baseRaw, sales_enabled: true });
  assert.equal(result.salesEnabled, true);
});
