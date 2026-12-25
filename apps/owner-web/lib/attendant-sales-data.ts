// O1 «مبيعات العمال». Follows exactly the dashboard's own period (from/to) — never re-derives bounds.
// Owner, accountant, shift manager (require_role inside the RPCs; require_feature(sales) too).
import { dataError } from "@fuelos/core";
import { parseAttendantFills, parseAttendantTotals, type AttendantFillRow, type AttendantTotalRow } from "./attendant-sales-rules";
import { supabase } from "./supabase";

const signal = () => AbortSignal.timeout(20_000);
const FILLS_PAGE_SIZE = 50;

export async function loadAttendantTotals(stationId: string, from: string, to: string): Promise<AttendantTotalRow[]> {
  const { data, error } = await supabase()
    .rpc("station_attendant_totals", { p_station: stationId, p_from: from, p_to: to })
    .abortSignal(signal());
  if (error) throw dataError(error);
  return parseAttendantTotals(data ?? []);
}

export type AttendantFillsPage = { rows: AttendantFillRow[]; hasMore: boolean };

export async function loadAttendantFillsPage(
  stationId: string, attendantId: string, from: string, to: string, cursor?: { beforeAt: string; beforeId: string },
): Promise<AttendantFillsPage> {
  const { data, error } = await supabase()
    .rpc("attendant_fills", {
      p_station: stationId, p_attendant: attendantId, p_from: from, p_to: to,
      p_before_at: cursor?.beforeAt ?? null, p_before_id: cursor?.beforeId ?? null, p_limit: FILLS_PAGE_SIZE,
    })
    .abortSignal(signal());
  if (error) throw dataError(error);
  const rows = parseAttendantFills(data ?? []);
  return { rows, hasMore: rows.length === FILLS_PAGE_SIZE };
}
