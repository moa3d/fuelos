// Pure rules for /stations «كل محطاتي» (my_stations_overview RPC). Only imports money.ts, which is
// itself import-free, so `node --test` runs this directly. Money/liters are summed as BigInt — never
// two different currencies together, never a float.
import { cents, centsStr, litersMilli, litersMilliStr } from "./money.ts";

export type StationOverviewRow = {
  stationId: string; stationName: string; city: string | null; status: string; currencyCode: string;
  myRole: string; salesOn: boolean; inventoryOn: boolean; periodFrom: string; periodTo: string;
  /** null together (not "0") whenever sales is off for that station — never show null as 0. */
  soldLiters: string | null; soldAmount: string | null; fills: number | null; shifts: number | null;
  openShifts: number | null; pendingApprovals: number | null;
  /** null when inventory is off for that station. */
  lowTanks: number | null;
};

/** Defensive parse of my_stations_overview()'s rows. Nulls stay null — a station with a section off
 * must read as "section off", not as a zero. */
export function parseStationsOverview(rows: unknown[]): StationOverviewRow[] {
  return rows.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
    const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
    return {
      stationId: String(r.station_id ?? ""),
      stationName: String(r.station_name ?? ""),
      city: str(r.city),
      status: String(r.station_status ?? ""),
      currencyCode: String(r.currency_code ?? ""),
      myRole: String(r.my_role ?? ""),
      salesOn: Boolean(r.sales_on ?? false),
      inventoryOn: Boolean(r.inventory_on ?? false),
      periodFrom: String(r.period_from ?? ""),
      periodTo: String(r.period_to ?? ""),
      soldLiters: str(r.sold_liters),
      soldAmount: str(r.sold_amount),
      fills: num(r.fills),
      shifts: num(r.shifts),
      openShifts: num(r.open_shifts),
      pendingApprovals: num(r.pending_approvals),
      lowTanks: num(r.low_tanks),
    };
  });
}

export type CurrencyTotal = { currencyCode: string; liters: string; amount: string; excludedStationNames: string[] };

/** One total per currency — never adds two different currencies together. A station whose sales
 * section is off contributes nothing (not 0) and is named (via stationLabel, so two excluded stations
 * sharing a name still read differently) in excludedStationNames instead, so the page can say «المجموع
 * لا يشمل …». */
export function stationsOverviewTotals(rows: StationOverviewRow[]): CurrencyTotal[] {
  const byCurrency = new Map<string, { liters: bigint; amount: bigint; excluded: string[] }>();
  for (const r of rows) {
    const bucket = byCurrency.get(r.currencyCode) ?? { liters: 0n, amount: 0n, excluded: [] };
    if (r.soldLiters === null || r.soldAmount === null) {
      bucket.excluded.push(stationLabel(r));
    } else {
      bucket.liters += litersMilli(r.soldLiters);
      bucket.amount += cents(r.soldAmount);
    }
    byCurrency.set(r.currencyCode, bucket);
  }
  return [...byCurrency.entries()].map(([currencyCode, b]) => ({
    currencyCode, liters: litersMilliStr(b.liters), amount: centsStr(b.amount), excludedStationNames: b.excluded,
  }));
}

/** «اسم — مدينة», or «اسم — #شورت‌آيدي» when the city is missing — two stations can share a name, so
 * something disambiguating always shows, never just the bare name. */
export function stationLabel(row: { stationName: string; city: string | null; stationId: string }): string {
  const suffix = row.city && row.city.trim() ? row.city.trim() : `#${row.stationId.slice(0, 8)}`;
  return `${row.stationName} — ${suffix}`;
}

/** Same threshold decides both the redirect (single station → straight to the dashboard) and whether
 * the «كل محطاتي» menu item shows at all. */
export function hasMultipleStations(membershipsCount: number): boolean {
  return membershipsCount > 1;
}

/** Tapping a station: switch to it, then open its dashboard — the all-stations page ignores whatever
 * section gates the currently-selected station has. */
export function stationClickTarget(stationId: string): { switchTo: string; navigateTo: string } {
  return { switchTo: stationId, navigateTo: "/dashboard" };
}

/** A low tank or a pending approval, right now — "as of now, whatever the period" per the spec. */
export function hasAlert(row: StationOverviewRow): boolean {
  return (row.lowTanks ?? 0) > 0 || (row.pendingApprovals ?? 0) > 0;
}

/** Alerted stations first, then the rest by sales amount descending; a station with sales off (null
 * amount) sorts after every station with a known amount. */
export function sortStations(rows: StationOverviewRow[]): StationOverviewRow[] {
  return [...rows].sort((a, b) => {
    const alertDiff = Number(hasAlert(b)) - Number(hasAlert(a));
    if (alertDiff !== 0) return alertDiff;
    const aAmount = a.soldAmount === null ? null : cents(a.soldAmount);
    const bAmount = b.soldAmount === null ? null : cents(b.soldAmount);
    if (aAmount === null && bAmount === null) return 0;
    if (aAmount === null) return 1;
    if (bAmount === null) return -1;
    return bAmount > aAmount ? 1 : bAmount < aAmount ? -1 : 0;
  });
}

/** «موافقة واحدة» / «موافقتان» / «N موافقات» (3–10) / «N موافقة» (11+) — Arabic number agreement for
 * the station card's pending-approvals alert. */
export function approvalsNote(n: number): string {
  if (n === 1) return "موافقة واحدة";
  if (n === 2) return "موافقتان";
  if (n >= 3 && n <= 10) return `${n} موافقات`;
  return `${n} موافقة`;
}

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

/** Badge shown only when the station is not active (per the spec). */
export function stationStatusBadge(status: string): { tone: Tone; label: string } {
  switch (status) {
    case "setup": return { tone: "info", label: "قيد الإعداد" };
    case "active": return { tone: "success", label: "نشطة" };
    case "suspended": return { tone: "danger", label: "موقوفة" };
    default: return { tone: "neutral", label: status };
  }
}
