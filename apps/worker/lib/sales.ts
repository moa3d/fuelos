// The attendant's fills of a shift, read from the outbox (the outbox row is the proof of the sale).
// The server's answer (amount) replaces the device's computation once the row is sent.
import type { OutboxRow } from "./db";
import { toCents } from "./money.ts";

export type PaymentMethod = "cash" | "card" | "credit" | "voucher";

export type LocalSale = {
  saleId: string;
  legId: string;
  nozzleId: string;
  litersMilli: number;
  amountCents: bigint;
  unitPriceCents: bigint;
  method: PaymentMethod;
  createdAt: string;
  status: OutboxRow["status"];
  /** From the outbox row's own meta (shift/page.tsx's save() already writes these) — "" / 0 for a
   * row saved before this field existed, or any other legacy/test fixture missing it. */
  pumpNumber: number;
  productName: string;
};

/** record_sale rows of a shift. `meta.amount` is the device's amount until the server answers. */
export function salesOfShift(rows: Iterable<OutboxRow>, shiftId: string): LocalSale[] {
  const out: LocalSale[] = [];
  for (const r of rows) {
    if (r.rpc !== "record_sale" || r.params.p_shift !== shiftId || r.status === "cancelled") continue;
    const serverAmount = r.result?.amount;
    const local = r.meta?.amount;
    out.push({
      saleId: r.id,
      legId: String(r.params.p_leg),
      nozzleId: String(r.params.p_nozzle),
      litersMilli: Math.round(Number(r.params.p_liters) * 1000),
      amountCents: (serverAmount !== undefined ? toCents(String(serverAmount)) : null) ?? toCents(String(local ?? "0")) ?? 0n,
      unitPriceCents: toCents(String(r.params.p_unit_price ?? "0")) ?? 0n,
      method: r.params.p_method as PaymentMethod,
      createdAt: r.createdAt,
      status: r.status,
      pumpNumber: Number(r.meta?.pump ?? 0),
      productName: r.meta?.product ?? "",
    });
  }
  return out;
}

/** Card + credit + voucher: what expected cash subtracts (cash fills don't change it). */
export function nonCashCents(sales: LocalSale[]): bigint {
  return sales.filter((s) => s.method !== "cash").reduce((sum, s) => sum + s.amountCents, 0n);
}

export function sumBy(sales: LocalSale[], method: PaymentMethod): { cents: bigint; count: number } {
  const list = sales.filter((s) => s.method === method);
  return { cents: list.reduce((sum, s) => sum + s.amountCents, 0n), count: list.length };
}

/** «تعبئاتي» current-shift totals: a refused (failed_permanent) row is shown in the list but excluded
 * here — nothing changed on the server for it (lib/outbox.ts's redoRefused). Pending rows ARE counted:
 * the attendant did fill it, it just hasn't reached the server yet. */
export function shiftFillsTotals(sales: LocalSale[]): { fills: number; litersMilli: number; amountCents: bigint } {
  const counted = sales.filter((s) => s.status !== "failed_permanent");
  return {
    fills: counted.length,
    litersMilli: counted.reduce((sum, s) => sum + s.litersMilli, 0),
    amountCents: counted.reduce((sum, s) => sum + s.amountCents, 0n),
  };
}

/** «تعبئة واحدة مرفوضة...» / «تعبئتان مرفوضتان...» / «N تعبئات مرفوضة...» (3–10) / «N تعبئة مرفوضة...»
 * (11+) — full Arabic number + adjective agreement for the refused-fills banner. */
export function refusedFillsNote(n: number): string {
  if (n === 1) return "تعبئة واحدة مرفوضة غير محسوبة أعلاه";
  if (n === 2) return "تعبئتان مرفوضتان غير محسوبتين أعلاه";
  if (n >= 3 && n <= 10) return `${n} تعبئات مرفوضة غير محسوبة أعلاه`;
  return `${n} تعبئة مرفوضة غير محسوبة أعلاه`;
}

/** The current-shift tab's status label. `cancelled` never reaches a displayed row — salesOfShift
 * already filters it out — but the parameter stays the full OutboxRow status so callers don't need
 * a separate narrowed type just to pass LocalSale.status through. */
export function fillStatusLabel(status: OutboxRow["status"]): string {
  return status === "sent" ? "أُرسلت" : status === "pending" ? "تنتظر الإنترنت" : status === "failed_permanent" ? "مرفوضة" : "أُلغيت";
}
