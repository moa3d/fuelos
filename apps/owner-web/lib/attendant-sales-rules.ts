// Pure rules for O1's «مبيعات العمال» card and fills panel. No imports, so `node --test` runs it
// directly. Money/liters stay the numeric strings the server sent — classification never routes
// through Number()/float, only inspects the string's sign and digits.

export type AttendantTotalRow = {
  attendantId: string; displayName: string; isActive: boolean;
  shifts: number; openShifts: number; fills: number;
  soldLiters: string; soldAmount: string; unrecordedLiters: string;
};

/** Defensive parse of station_attendant_totals()'s rows. */
export function parseAttendantTotals(rows: unknown[]): AttendantTotalRow[] {
  return rows.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return {
      attendantId: String(r.attendant_id ?? ""),
      displayName: String(r.display_name ?? ""),
      isActive: Boolean(r.is_active ?? false),
      shifts: Number(r.shifts ?? 0),
      openShifts: Number(r.open_shifts ?? 0),
      fills: Number(r.fills ?? 0),
      soldLiters: String(r.sold_liters ?? "0"),
      soldAmount: String(r.sold_amount ?? "0"),
      unrecordedLiters: String(r.unrecorded_liters ?? "0"),
    };
  });
}

export type AttendantFillRow = {
  saleId: string; filledAt: string; receivedAt: string; pumpNumber: number; productName: string;
  liters: string; unitPrice: string; amount: string; method: string;
  status: "recorded" | "pending_approval" | "voided";
  invoiceNumber: number | null; companyName: string | null; customerName: string | null;
};

/** Defensive parse of attendant_fills()'s rows (the panel's paginated detail list). A voided row is
 * still present here — listed, just excluded from station_attendant_totals()'s own sums. */
export function parseAttendantFills(rows: unknown[]): AttendantFillRow[] {
  return rows.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return {
      saleId: String(r.sale_id ?? ""),
      filledAt: String(r.filled_at ?? ""),
      receivedAt: String(r.received_at ?? ""),
      pumpNumber: Number(r.pump_number ?? 0),
      productName: String(r.product_name ?? ""),
      liters: String(r.liters ?? "0"),
      unitPrice: String(r.unit_price ?? "0"),
      amount: String(r.amount ?? "0"),
      method: String(r.payment_method ?? ""),
      status: (r.status as AttendantFillRow["status"]) ?? "recorded",
      invoiceNumber: r.invoice_number === null || r.invoice_number === undefined ? null : Number(r.invoice_number),
      companyName: r.company_name === null || r.company_name === undefined ? null : String(r.company_name),
      customerName: r.customer_name === null || r.customer_name === undefined ? null : String(r.customer_name),
    };
  });
}

export type UnrecordedClass = "zero" | "positive" | "negative";

/**
 * unrecorded_liters classified without ever parsing the string through a float:
 * - "zero"     → shown as plain "0" (meter and recorded fills agree)
 * - "positive" → sold more than recorded — a gap to fix, warning tone
 * - "negative" → recorded more than the meter shows — never call it theft; info tone, one explanation line
 */
export function unrecordedClass(unrecordedLiters: string): UnrecordedClass {
  const v = unrecordedLiters.trim();
  if (/^-?0+(\.0+)?$/.test(v)) return "zero";
  return v.startsWith("-") ? "negative" : "positive";
}

/** The digits only, sign stripped — still a string, never routed through Number(). */
export function absLitersString(value: string): string {
  const v = value.trim();
  return v.startsWith("-") ? v.slice(1) : v;
}
