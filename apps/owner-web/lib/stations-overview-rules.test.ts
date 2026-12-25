import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvalsNote, hasAlert, hasMultipleStations, parseStationsOverview, sortStations, stationClickTarget, stationLabel,
  stationStatusBadge, stationsOverviewTotals, type StationOverviewRow,
} from "./stations-overview-rules.ts";

function row(overrides: Partial<StationOverviewRow> & { stationId: string }): StationOverviewRow {
  return {
    stationName: "محطة النور", city: "دمشق", status: "active", currencyCode: "SYP", myRole: "owner",
    salesOn: true, inventoryOn: true, periodFrom: "2026-12-25T00:00:00Z", periodTo: "2026-12-26T00:00:00Z",
    soldLiters: "100.000", soldAmount: "500000", fills: 10, shifts: 2, openShifts: 0, pendingApprovals: 0, lowTanks: 0,
    ...overrides,
  };
}

// ---- parseStationsOverview ----

test("parseStationsOverview: maps the RPC's snake_case rows, nulls stay null (section off)", () => {
  const rows = parseStationsOverview([{
    station_id: "s1", station_name: "محطة النور", city: "دمشق", station_status: "active", currency_code: "SYP",
    my_role: "owner", sales_on: false, inventory_on: true, period_from: "a", period_to: "b",
    sold_liters: null, sold_amount: null, fills: null, shifts: null, open_shifts: null, pending_approvals: null, low_tanks: 2,
  }]);
  assert.deepEqual(rows, [{
    stationId: "s1", stationName: "محطة النور", city: "دمشق", status: "active", currencyCode: "SYP", myRole: "owner",
    salesOn: false, inventoryOn: true, periodFrom: "a", periodTo: "b",
    soldLiters: null, soldAmount: null, fills: null, shifts: null, openShifts: null, pendingApprovals: null, lowTanks: 2,
  }]);
});

test("parseStationsOverview: a missing city stays null, never an empty string treated as present", () => {
  const [r] = parseStationsOverview([{ station_id: "s1", city: null }]);
  assert.equal(r.city, null);
});

// ---- stationsOverviewTotals: currencies never added together ----

test("stationsOverviewTotals: two stations in different currencies stay as two separate totals", () => {
  const rows = [
    row({ stationId: "s1", currencyCode: "SYP", soldLiters: "100.000", soldAmount: "500000" }),
    row({ stationId: "s2", currencyCode: "USD", soldLiters: "50.000", soldAmount: "200" }),
  ];
  const totals = stationsOverviewTotals(rows);
  assert.equal(totals.length, 2);
  const syp = totals.find((t) => t.currencyCode === "SYP")!;
  const usd = totals.find((t) => t.currencyCode === "USD")!;
  assert.equal(syp.liters, "100");
  assert.equal(syp.amount, "500000");
  assert.equal(usd.liters, "50");
  assert.equal(usd.amount, "200");
});

test("stationsOverviewTotals: two stations in the SAME currency are summed without floats", () => {
  const rows = [
    row({ stationId: "s1", currencyCode: "SYP", soldLiters: "100.500", soldAmount: "500000.50" }),
    row({ stationId: "s2", currencyCode: "SYP", soldLiters: "50.250", soldAmount: "200000.25" }),
  ];
  const [total] = stationsOverviewTotals(rows);
  assert.equal(total.liters, "150.750");
  assert.equal(total.amount, "700000.75");
});

test("stationsOverviewTotals: a station with sales off contributes nothing and is named, not summed as 0", () => {
  const rows = [
    row({ stationId: "s1", currencyCode: "SYP", soldLiters: "100.000", soldAmount: "500000" }),
    row({ stationId: "s2", stationName: "محطة الشام", currencyCode: "SYP", salesOn: false, soldLiters: null, soldAmount: null }),
  ];
  const [total] = stationsOverviewTotals(rows);
  assert.equal(total.liters, "100", "the off station's null must not be treated as 0 and added in");
  assert.equal(total.amount, "500000");
  assert.deepEqual(total.excludedStationNames, ["محطة الشام — دمشق"]);
});

// ---- stationLabel: two stations with the same name are distinguishable ----

test("stationLabel: same name, different city → different labels", () => {
  const a = stationLabel(row({ stationId: "s1", stationName: "محطة النور", city: "دمشق" }));
  const b = stationLabel(row({ stationId: "s2", stationName: "محطة النور", city: "حلب" }));
  assert.notEqual(a, b);
});

test("stationLabel: same name, both missing city → still distinguishable via the station id", () => {
  const a = stationLabel(row({ stationId: "s1111111-aaaa", stationName: "محطة النور", city: null }));
  const b = stationLabel(row({ stationId: "s2222222-bbbb", stationName: "محطة النور", city: null }));
  assert.notEqual(a, b);
  assert.match(a, /#/);
});

// ---- hasMultipleStations: menu item visibility + redirect, same logic ----

test("hasMultipleStations: false for 0 or 1 membership (redirect, no menu item)", () => {
  assert.equal(hasMultipleStations(0), false);
  assert.equal(hasMultipleStations(1), false);
});

test("hasMultipleStations: true for 2+ memberships (show the page and its menu item)", () => {
  assert.equal(hasMultipleStations(2), true);
  assert.equal(hasMultipleStations(5), true);
});

// ---- stationClickTarget: tapping a station switches and opens its dashboard ----

test("stationClickTarget: switches to the tapped station and opens the dashboard", () => {
  assert.deepEqual(stationClickTarget("s1"), { switchTo: "s1", navigateTo: "/dashboard" });
});

// ---- hasAlert / sortStations: alerts first, then by sales ----

test("hasAlert: a low tank or a pending approval counts; everything else doesn't", () => {
  assert.equal(hasAlert(row({ stationId: "s1", lowTanks: 1 })), true);
  assert.equal(hasAlert(row({ stationId: "s1", pendingApprovals: 1 })), true);
  assert.equal(hasAlert(row({ stationId: "s1", lowTanks: 0, pendingApprovals: 0 })), false);
  assert.equal(hasAlert(row({ stationId: "s1", lowTanks: null, pendingApprovals: null })), false);
});

test("sortStations: alert stations first, then the rest by sales amount descending", () => {
  const rows = [
    row({ stationId: "low-sales", soldAmount: "100" }),
    row({ stationId: "alerted", soldAmount: "50", lowTanks: 1 }),
    row({ stationId: "high-sales", soldAmount: "900" }),
  ];
  const sorted = sortStations(rows).map((r) => r.stationId);
  assert.deepEqual(sorted, ["alerted", "high-sales", "low-sales"]);
});

test("sortStations: a station with sales off (null amount) sorts after every station with a known amount", () => {
  const rows = [
    row({ stationId: "off", soldAmount: null }),
    row({ stationId: "on", soldAmount: "1" }),
  ];
  assert.deepEqual(sortStations(rows).map((r) => r.stationId), ["on", "off"]);
});

// ---- stationStatusBadge ----

test("stationStatusBadge: the three station_status values", () => {
  assert.deepEqual(stationStatusBadge("active"), { tone: "success", label: "نشطة" });
  assert.deepEqual(stationStatusBadge("setup"), { tone: "info", label: "قيد الإعداد" });
  assert.deepEqual(stationStatusBadge("suspended"), { tone: "danger", label: "موقوفة" });
});

test("approvalsNote: Arabic number agreement for the pending-approvals alert", () => {
  assert.equal(approvalsNote(1), "موافقة واحدة");
  assert.equal(approvalsNote(2), "موافقتان");
  assert.equal(approvalsNote(3), "3 موافقات");
  assert.equal(approvalsNote(10), "10 موافقات");
  assert.equal(approvalsNote(11), "11 موافقة");
});
