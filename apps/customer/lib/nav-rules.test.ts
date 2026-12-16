import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV_TABS, activeTab, tabHref } from "./nav-rules.ts";

test("NAV_TABS order and labels", () => {
  assert.deepEqual(NAV_TABS.map((t) => t.label), ["الرئيسية", "فواتيري", "بطاقتي", "المكافآت", "حسابي"]);
});
test("activeTab", () => {
  assert.equal(activeTab("/"), "home");
  assert.equal(activeTab("/station/abc"), "home");
  assert.equal(activeTab("/ads"), "home");
  assert.equal(activeTab("/invoices"), "invoices");
  assert.equal(activeTab("/invoices/42"), "invoices");
  assert.equal(activeTab("/card"), "card");
  assert.equal(activeTab("/rewards"), "rewards");
  assert.equal(activeTab("/account"), "account");
  assert.equal(activeTab("/vehicles"), "account");
  assert.equal(activeTab("/complaints"), "account");
  assert.equal(activeTab("/invoicesx"), null);
  assert.equal(activeTab("/login"), null);
});
test("tabHref sends guests to login except home", () => {
  assert.equal(tabHref("home", false), "/");
  assert.equal(tabHref("card", false), "/login");
  assert.equal(tabHref("account", false), "/login");
  assert.equal(tabHref("rewards", true), "/rewards");
  assert.equal(tabHref("account", true), "/account");
});
