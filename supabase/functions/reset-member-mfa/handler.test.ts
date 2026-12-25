// Unit tests for the reset handler (no network): node --test supabase/functions/reset-member-mfa/handler.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { handle, type Deps } from "./handler.ts";

const ST = "257a0e79-72f1-4267-92f8-6829a0ee9dd4";
const U = "11111111-0000-4000-8000-000000000001";
function setup(over: Partial<Deps> = {}) {
  const calls: string[] = [];
  const deps: Deps = {
    callerIsPlatformAdmin: async () => ({ userId: "admin" }),
    isResettable: async () => true,
    audit: async (r) => { calls.push(`audit:${r.actor_id}:${r.reason}`); },
    removeFactors: async () => { calls.push("remove"); return 2; },
    ...over,
  };
  return { deps, calls };
}
const req = (body: unknown, jwt = "t") => new Request("http://x/reset-member-mfa", {
  method: "POST", headers: jwt ? { authorization: `Bearer ${jwt}` } : {}, body: JSON.stringify(body),
});
const good = { station_id: ST, user_id: U, reason: " lost phone " };

test("audits first, then removes", async () => {
  const { deps, calls } = setup();
  const res = await handle(req(good), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { removed: 2 });
  assert.deepEqual(calls, ["audit:admin:lost phone", "remove"]);
});
test("only a platform admin", async () => {
  const { deps, calls } = setup({ callerIsPlatformAdmin: async () => ({ error: "forbidden" }) });
  assert.equal((await handle(req(good), deps)).status, 403);
  assert.equal((await handle(req(good, ""), setup().deps)).status, 403);
  assert.deepEqual(calls, []);
});
test("refuses bad input, a missing reason and a non-member", async () => {
  const { deps, calls } = setup();
  for (const b of [null, { ...good, station_id: "x" }, { ...good, user_id: 5 }, { ...good, reason: "  " }]) {
    assert.equal((await handle(req(b), deps)).status, 400);
  }
  assert.equal((await handle(req(good), setup({ isResettable: async () => false }).deps)).status, 404);
  assert.deepEqual(calls, []);
});
test("no reset when the audit row cannot be written", async () => {
  const { deps, calls } = setup({ audit: async () => { throw new Error("db"); } });
  assert.equal((await handle(req(good), deps)).status, 500);
  assert.deepEqual(calls, []);
});
