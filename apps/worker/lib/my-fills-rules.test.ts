import assert from "node:assert/strict";
import { test } from "node:test";
import { nextKeysetCursor, saleStatusLabel, saleStatusTone } from "@fuelos/core";
import {
  parseMyFillsResponse, pendingFillsCount, pendingFillsNote, resolveFillsTabStatus,
} from "./my-fills-rules.ts";

/** A test-only stand-in for my_fills()/attendant_fills()'s own ordering and WHERE clause:
 * `order by filled_at desc, sale_id desc` and `(filled_at, sale_id) < (before_at, before_id)`. */
function serverPage(all: { at: string; id: string }[], before: { beforeAt: string; beforeId: string } | undefined, limit: number) {
  const ordered = [...all].sort((a, b) => (a.at === b.at ? b.id.localeCompare(a.id) : b.at.localeCompare(a.at)));
  const filtered = before
    ? ordered.filter((r) => r.at < before.beforeAt || (r.at === before.beforeAt && r.id < before.beforeId))
    : ordered;
  return filtered.slice(0, limit);
}

test("parseMyFillsResponse: a later page's totals is null, not a crash", () => {
  const result = parseMyFillsResponse({ from: "2026-12-01T00:00:00Z", totals: null, rows: [] });
  assert.equal(result.totals, null);
  assert.deepEqual(result.rows, []);
});

test("parseMyFillsResponse: a voided fill is kept in the rows (shown, excluded only from totals server-side)", () => {
  const result = parseMyFillsResponse({
    from: "2026-12-01T00:00:00Z",
    totals: { fills: 1, liters: "40.000", amount: "500000" }, // the voided row is NOT in this count
    rows: [
      { sale_id: "s1", filled_at: "2026-12-25T08:00:00Z", pump_number: 2, product_name: "بنزين 95", liters: "40.000", unit_price: "12500", amount: "500000", payment_method: "cash", status: "recorded", invoice_number: null, company_name: null },
      { sale_id: "s2", filled_at: "2026-12-25T07:00:00Z", pump_number: 2, product_name: "بنزين 95", liters: "20.000", unit_price: "12500", amount: "250000", payment_method: "cash", status: "voided", invoice_number: null, company_name: null },
    ],
  });
  assert.equal(result.rows.length, 2, "both rows are kept, including the voided one");
  assert.equal(result.rows[1].status, "voided");
  assert.equal(result.totals?.fills, 1, "the totals the server sent already excludes the voided row");
});

test("saleStatusLabel / saleStatusTone: the three sale_status values (matches the owner customers page's existing labels)", () => {
  assert.equal(saleStatusLabel("recorded"), "مسجّلة");
  assert.equal(saleStatusTone("recorded"), "success");
  assert.equal(saleStatusLabel("pending_approval"), "بانتظار موافقة");
  assert.equal(saleStatusTone("pending_approval"), "warning");
  assert.equal(saleStatusLabel("voided"), "ملغاة");
  assert.equal(saleStatusTone("voided"), "danger");
});

test("resolveFillsTabStatus: offline wins over everything else — the first tab must stay usable", () => {
  assert.equal(resolveFillsTabStatus({ online: false, hasError: false, rowCount: 5 }), "offline");
  assert.equal(resolveFillsTabStatus({ online: false, hasError: true, errorMessage: "FUELOS_FEATURE_DISABLED", rowCount: 0 }), "offline");
});

test("resolveFillsTabStatus: sales feature off → a distinct state, not the generic error banner", () => {
  // the FUELOS_* code is the thrown Error's own .message, per this codebase's convention — not .code
  assert.equal(resolveFillsTabStatus({ online: true, hasError: true, errorMessage: "FUELOS_FEATURE_DISABLED", rowCount: 0 }), "feature_disabled");
});

test("resolveFillsTabStatus: any other failure → generic error", () => {
  assert.equal(resolveFillsTabStatus({ online: true, hasError: true, errorMessage: "FUELOS_INTERNAL", rowCount: 0 }), "error");
  assert.equal(resolveFillsTabStatus({ online: true, hasError: true, rowCount: 0 }), "error");
});

test("resolveFillsTabStatus: no error, no rows → empty; rows present → ready", () => {
  assert.equal(resolveFillsTabStatus({ online: true, hasError: false, rowCount: 0 }), "empty");
  assert.equal(resolveFillsTabStatus({ online: true, hasError: false, rowCount: 3 }), "ready");
});

test("pendingFillsCount: only pending record_sale rows count — sent/failed/other rpcs don't", () => {
  const rows = [
    { rpc: "record_sale", status: "pending" },
    { rpc: "record_sale", status: "pending" },
    { rpc: "record_sale", status: "sent" },
    { rpc: "record_sale", status: "failed_permanent" },
    { rpc: "open_shift", status: "pending" },
  ];
  assert.equal(pendingFillsCount(rows), 2);
});

test("pendingFillsCount: nothing pending → 0", () => {
  assert.equal(pendingFillsCount([]), 0);
});

test("pendingFillsNote: Arabic number + adjective/verb agreement for the pending-fills note", () => {
  assert.equal(pendingFillsNote(1), "تعبئة واحدة لم تُرسل بعد وغير محسوبة هنا");
  assert.equal(pendingFillsNote(2), "تعبئتان لم تُرسلا بعد وغير محسوبتين هنا");
  assert.equal(pendingFillsNote(3), "3 تعبئات لم تُرسل بعد وغير محسوبة هنا");
  assert.equal(pendingFillsNote(10), "10 تعبئات لم تُرسل بعد وغير محسوبة هنا");
  assert.equal(pendingFillsNote(11), "11 تعبئة لم تُرسل بعد وغير محسوبة هنا");
});

test("paging via nextKeysetCursor walks the whole dataset with no gaps or repeats, including same-timestamp rows", () => {
  const all = [
    { at: "2026-12-25T08:00:00Z", id: "s1" },
    { at: "2026-12-25T08:00:00Z", id: "s2" }, // same filled_at as s1 — the sale_id tiebreaker matters
    { at: "2026-12-25T07:30:00Z", id: "s3" },
    { at: "2026-12-25T07:00:00Z", id: "s4" },
    { at: "2026-12-25T06:00:00Z", id: "s5" },
    { at: "2026-12-25T05:00:00Z", id: "s6" },
    { at: "2026-12-25T04:00:00Z", id: "s7" },
  ];
  const pageSize = 2;
  const seen: string[] = [];
  let cursor: { beforeAt: string; beforeId: string } | undefined;
  for (let guard = 0; guard < 10; guard++) {
    const page = serverPage(all, cursor, pageSize);
    if (page.length === 0) break;
    seen.push(...page.map((r) => r.id));
    cursor = nextKeysetCursor(page);
    if (page.length < pageSize) break; // fewer than the limit means the end, per the spec
  }
  // same filled_at as s1/s2: sale_id desc puts the larger id (s2) first
  assert.deepEqual(seen, ["s2", "s1", "s3", "s4", "s5", "s6", "s7"], "every row exactly once, in order, nothing skipped or repeated");
});
