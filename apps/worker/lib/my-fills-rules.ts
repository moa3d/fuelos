// Pure rules for the worker's «تعبئاتي» screen — the «اليوم»/«آخر 30 يوماً» tabs (my_fills RPC) and
// the current-shift tab's "N تعبئات لم تُرسل بعد" note. No imports, so `node --test` runs it directly.
// Money/liters stay as the numeric strings the server sent — never parsed through float here.

export type MyFillsRow = {
  saleId: string; filledAt: string; pumpNumber: number; productName: string;
  liters: string; unitPrice: string; amount: string; method: string;
  status: "recorded" | "pending_approval" | "voided";
  invoiceNumber: number | null; companyName: string | null;
};
export type MyFillsTotals = { fills: number; liters: string; amount: string };
export type MyFillsResult = { from: string; totals: MyFillsTotals | null; rows: MyFillsRow[] };

/** Defensive parse of my_fills()'s jsonb: `totals` is null on a later page; a voided row is still
 * present in `rows` (listed, just excluded from `totals` server-side). */
export function parseMyFillsResponse(raw: unknown): MyFillsResult {
  const r = (raw ?? {}) as { from?: unknown; totals?: unknown; rows?: unknown };
  const rawRows = Array.isArray(r.rows) ? r.rows : [];
  const rows: MyFillsRow[] = rawRows.map((x) => {
    const row = (x ?? {}) as Record<string, unknown>;
    return {
      saleId: String(row.sale_id ?? ""),
      filledAt: String(row.filled_at ?? ""),
      pumpNumber: Number(row.pump_number ?? 0),
      productName: String(row.product_name ?? ""),
      liters: String(row.liters ?? "0"),
      unitPrice: String(row.unit_price ?? "0"),
      amount: String(row.amount ?? "0"),
      method: String(row.payment_method ?? ""),
      status: (row.status as MyFillsRow["status"]) ?? "recorded",
      invoiceNumber: row.invoice_number === null || row.invoice_number === undefined ? null : Number(row.invoice_number),
      companyName: row.company_name === null || row.company_name === undefined ? null : String(row.company_name),
    };
  });
  const t = r.totals as Record<string, unknown> | null | undefined;
  const totals: MyFillsTotals | null = t
    ? { fills: Number(t.fills ?? 0), liters: String(t.liters ?? "0"), amount: String(t.amount ?? "0") }
    : null;
  return { from: String(r.from ?? ""), totals, rows };
}

export type FillsTabStatus = "offline" | "feature_disabled" | "error" | "empty" | "ready";

/**
 * Which state the «اليوم»/«آخر 30 يوماً» tab shows. Offline wins over everything — the current-shift
 * tab stays usable regardless, but these two tabs need the server and must say so plainly.
 *
 * `errorMessage` is the thrown Error's own `.message` — this codebase's convention (packages/core's
 * errors.ts / retry.ts) is that a RPC's FUELOS_* code is the raised message text itself, not `.code`
 * (which is just the raw Postgres SQLSTATE, e.g. "P0001" for every RAISE EXCEPTION here).
 */
export function resolveFillsTabStatus(input: { online: boolean; hasError: boolean; errorMessage?: string; rowCount: number }): FillsTabStatus {
  if (!input.online) return "offline";
  if (input.hasError) return input.errorMessage === "FUELOS_FEATURE_DISABLED" ? "feature_disabled" : "error";
  return input.rowCount === 0 ? "empty" : "ready";
}

/** «N تعبئات لم تُرسل بعد وغير محسوبة هنا» — only genuinely still-pending record_sale rows, device-wide
 * (not scoped to the active tab's period): a refused row needs the attendant to redo it, not a wait. */
export function pendingFillsCount(rows: Iterable<{ rpc: string; status: string }>): number {
  let n = 0;
  for (const r of rows) if (r.rpc === "record_sale" && r.status === "pending") n++;
  return n;
}

/** «تعبئة واحدة لم تُرسل...» / «تعبئتان لم تُرسلا...» / «N تعبئات لم تُرسل...» (3–10) / «N تعبئة لم
 * تُرسل...» (11+) — full Arabic number + verb/adjective agreement for the pending-fills note. */
export function pendingFillsNote(n: number): string {
  if (n === 1) return "تعبئة واحدة لم تُرسل بعد وغير محسوبة هنا";
  if (n === 2) return "تعبئتان لم تُرسلا بعد وغير محسوبتين هنا";
  if (n >= 3 && n <= 10) return `${n} تعبئات لم تُرسل بعد وغير محسوبة هنا`;
  return `${n} تعبئة لم تُرسل بعد وغير محسوبة هنا`;
}
