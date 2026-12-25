import { strict as assert } from "node:assert";
import { describe, test } from "node:test";
import {
  isExpectedError,
  scrubEvent,
  fuelosBeforeSend,
  FUELOS_DATA_COLLECTION,
} from "./monitoring.ts";

describe("isExpectedError", () => {
  test("known FUELOS codes are expected", () => {
    assert.equal(isExpectedError({ message: "FUELOS_PIN_INVALID" }, true), true);
    assert.equal(isExpectedError(new Error("FUELOS_INSUFFICIENT_POINTS"), true), true);
    assert.equal(isExpectedError({ code: "42501", message: "permission denied" }, true), true);
    assert.equal(isExpectedError(new Error("FUELOS_SOMETHING_NEW"), true), false);
    assert.equal(isExpectedError(new TypeError("Cannot read properties of undefined"), true), false);
  });
  test("network failures are expected only when offline", () => {
    assert.equal(isExpectedError(new TypeError("Failed to fetch"), false), true);
    assert.equal(isExpectedError(new TypeError("Failed to fetch"), true), false);
  });
});

describe("scrubEvent", () => {
  test("two-step verification: a code, totp enrollment payload, or factor secret is never kept", () => {
    const out = scrubEvent({
      extra: { code: "123456", totp: { qr_code: "<svg/>", secret: "ABC", uri: "otpauth://totp/x?secret=ABC" }, friendlyName: "هاتفي", note: "ok" },
      breadcrumbs: [{ data: { code: "654321", challengeId: "c1" } }],
    });
    assert.deepEqual(out.extra, { note: "ok" });
    assert.deepEqual(out.breadcrumbs[0].data, { challengeId: "c1" });
  });

  test("removes sensitive keys and keeps only user.id", () => {
    const out = scrubEvent({
      user: { id: "u1", email: "a@b.c", username: "x", ip_address: "1.2.3.4" },
      extra: { pin: "1234", qr_token: "ABC", note: "ok", nested: { password: "p", phone: "09" } },
      request: { url: "/x", data: { full_name: "معد" }, cookies: { a: "b" }, headers: { authorization: "t" } },
      breadcrumbs: [{ data: { access_token: "t", step: 2 } }],
      contexts: { browser: { name: "Chrome" } },
    });
    assert.deepEqual(out.user, { id: "u1" });
    assert.deepEqual(out.extra, { note: "ok", nested: {} });
    assert.equal(out.request.data, undefined);
    assert.equal(out.request.cookies, undefined);
    assert.equal(out.request.headers, undefined);
    assert.deepEqual(out.breadcrumbs[0].data, { step: 2 });
    assert.deepEqual(out.contexts, { browser: { name: "Chrome" } });
  });
});

describe("FUELOS_DATA_COLLECTION", () => {
  test("data collection turns every personal category off", () => {
    assert.equal(FUELOS_DATA_COLLECTION.userInfo, false);
    assert.equal(FUELOS_DATA_COLLECTION.cookies, false);
    assert.equal(FUELOS_DATA_COLLECTION.httpHeaders, false);
    assert.deepEqual(FUELOS_DATA_COLLECTION.httpBodies, []);
    assert.equal(FUELOS_DATA_COLLECTION.urlQueryParams, false);
    assert.equal(FUELOS_DATA_COLLECTION.stackFrameVariables, false);
  });
});

describe("fuelosBeforeSend", () => {
  test("drops expected errors", () => {
    assert.equal(fuelosBeforeSend({}, { originalException: new Error("FUELOS_PIN_LOCKED") }), null);
    assert.notEqual(fuelosBeforeSend({}, { originalException: new Error("boom") }), null);
  });
});
