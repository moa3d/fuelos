// O5 «العملاء والديون». Company accounts carry credit (سائق/مركبة/حد ائتماني — glossary); individual customers
// pay at the pump and carry no station credit, so they get a lighter read-only view. Balances and aging come
// directly from company_unpaid_lots() on the server (no client-side FIFO over capped rows). Freezing/suspending
// and adding a driver or vehicle are plain table writes under RLS (owner/accountant).
import { errorMessage } from "@fuelos/core";
import { type CompanyStatus } from "./company-rules";
import { lotsToCompanyFigures } from "./customers-rules";
import { supabase } from "./supabase";

type Num = number | string;
const signal = () => AbortSignal.timeout(20_000);

export type Driver = { id: string; name: string; phone: string | null; authorized: boolean };
export type Vehicle = { id: string; plate: string; label: string | null; active: boolean };
export type Txn = { id: string; kind: "sale" | "payment"; amount: Num; at: string; status?: string; note?: string | null };

export type Company = {
  id: string; name: string; status: CompanyStatus; creditLimit: Num; billingDay: number; qrToken: string | null;
  drivers: Driver[]; vehicles: Vehicle[]; txns: Txn[];
  remainingCents: bigint; balanceCents: bigint; overdueDays: number | null; utilPct: number;
};

export type CustomerRow = { id: string; name: string; phone: string | null; invoiceCount: number; totalCents: bigint };

export type CustomersData = { companies: Company[]; customers: CustomerRow[]; fetchedAt: string };

export async function loadCustomers(stationId: string): Promise<CustomersData> {
  const sb = supabase();

  // Phase 1: company list + unpaid lots from the DB (no client-side FIFO over capped rows)
  const [companiesRes, lotsRes] = await Promise.all([
    sb.from("company_accounts").select("id, name, status, credit_limit, billing_day, qr_token").eq("station_id", stationId).order("name").abortSignal(signal()),
    sb.rpc("company_unpaid_lots", { p_station: stationId }).abortSignal(signal()),
  ]);
  const failed1 = [companiesRes, lotsRes].find((r) => r.error);
  if (failed1?.error) throw new Error(failed1.error.message);

  const companyIds = (companiesRes.data ?? []).map((c) => c.id as string);
  const limitMap = new Map((companiesRes.data ?? []).map((c) => [c.id as string, toCents(c.credit_limit)]));
  const now = Date.now();

  // Phase 2: drivers, vehicles (scoped to this station's companies), and display-only transaction lists
  const [driversRes, vehiclesRes, creditSalesRes, paymentsRes] = companyIds.length === 0
    ? [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }, { data: [], error: null }]
    : await Promise.all([
        sb.from("company_drivers").select("id, company_account_id, full_name, phone, is_authorized").in("company_account_id", companyIds).abortSignal(signal()),
        sb.from("vehicles").select("id, company_account_id, plate, label, is_active").not("company_account_id", "is", null).in("company_account_id", companyIds).abortSignal(signal()),
        // last 200 credit sales — display only, NOT used for balance math
        sb.from("sales").select("id, company_account_id, amount, status, received_at").eq("station_id", stationId).eq("payment_method", "credit").neq("status", "voided").order("received_at", { ascending: false }).limit(200).abortSignal(signal()),
        // last 200 payments — display only, NOT used for balance math
        sb.from("company_payments").select("id, company_account_id, amount, received_at, note").in("company_account_id", companyIds).order("received_at", { ascending: false }).limit(200).abortSignal(signal()),
      ]);
  const failed2 = [driversRes, vehiclesRes, creditSalesRes, paymentsRes].find((r) => r.error);
  if (failed2?.error) throw new Error(failed2.error.message);

  // Compute per-company balance/aging from the DB lots (accurate, never capped)
  const figures = lotsToCompanyFigures(lotsRes.data ?? [], companyIds, limitMap, now);

  const companies: Company[] = (companiesRes.data ?? []).map((c) => {
    const fig = figures.get(c.id)!;
    const sales = (creditSalesRes.data ?? []).filter((s) => s.company_account_id === c.id);
    const payments = (paymentsRes.data ?? []).filter((p) => p.company_account_id === c.id);
    const txns: Txn[] = [
      ...sales.map((s): Txn => ({ id: s.id, kind: "sale", amount: s.amount, at: s.received_at, status: s.status })),
      ...payments.map((p): Txn => ({ id: p.id, kind: "payment", amount: p.amount, at: p.received_at, note: p.note })),
    ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    return {
      id: c.id, name: c.name, status: c.status as CompanyStatus, creditLimit: c.credit_limit, billingDay: c.billing_day, qrToken: c.qr_token,
      drivers: (driversRes.data ?? []).filter((d) => d.company_account_id === c.id).map((d) => ({ id: d.id, name: d.full_name, phone: d.phone, authorized: d.is_authorized })),
      vehicles: (vehiclesRes.data ?? []).filter((v) => v.company_account_id === c.id).map((v) => ({ id: v.id, plate: v.plate, label: v.label, active: v.is_active })),
      txns, ...fig,
    };
  });

  // Individuals: replace triple-read (invoices → custIds → customers + saleAmounts) with one RPC
  const totalsRes = await sb.rpc("station_customer_totals", { p_station: stationId }).abortSignal(signal());
  if (totalsRes.error) throw new Error(totalsRes.error.message);
  const customers: CustomerRow[] = (totalsRes.data ?? []).map((row: { customer_id: string; full_name: string | null; phone: string | null; invoice_count: number; total: string }) => ({
    id: row.customer_id,
    name: row.full_name ?? "بلا اسم",
    phone: row.phone,
    invoiceCount: row.invoice_count,
    totalCents: toCents(row.total),
  }));

  return { companies, customers, fetchedAt: new Date().toISOString() };
}

function toCents(v: Num): bigint {
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?/.exec(String(v).trim());
  if (!m) return 0n;
  const c = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -c : c;
}

// ---------- writes ----------
export type Outcome = { ok: true } | { ok: false; message: string };
const LOCAL: Record<string, string> = { FUELOS_PERMISSION_DENIED: "هذا الإجراء متاح لصاحب المحطة أو المحاسب فقط" };
function messageOf(e: { message?: string; code?: string } | null): string {
  const code = e?.message?.startsWith("FUELOS_") ? e.message.trim() : e?.code === "42501" ? "FUELOS_PERMISSION_DENIED" : undefined;
  return (code && LOCAL[code]) || errorMessage(code);
}

export async function createCompany(stationId: string, name: string, creditLimit: string, billingDay: number): Promise<Outcome> {
  const { error } = await supabase().from("company_accounts").insert({
    station_id: stationId, name, credit_limit: creditLimit, billing_day: billingDay,
  }).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

export async function setCompanyStatus(companyId: string, status: CompanyStatus): Promise<Outcome> {
  const { error } = await supabase().from("company_accounts").update({ status }).eq("id", companyId).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

export async function addDriver(companyId: string, name: string, phone: string | null): Promise<Outcome> {
  const { error } = await supabase().from("company_drivers").insert({ company_account_id: companyId, full_name: name, phone }).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

export async function setDriverAuthorized(driverId: string, authorized: boolean): Promise<Outcome> {
  const { error } = await supabase().from("company_drivers").update({ is_authorized: authorized }).eq("id", driverId).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

export async function addVehicle(companyId: string, plate: string, label: string | null): Promise<Outcome> {
  const { error } = await supabase().from("vehicles").insert({ company_account_id: companyId, plate, label }).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

export async function setVehicleActive(vehicleId: string, active: boolean): Promise<Outcome> {
  const { error } = await supabase().from("vehicles").update({ is_active: active }).eq("id", vehicleId).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}

/** Owner or accountant. Multi-table (payment + ledger entry), so it goes through the RPC. */
export async function recordPayment(companyId: string, amount: string, paidTo: "cash" | "bank", note: string | null): Promise<Outcome> {
  const { error } = await supabase().rpc("record_company_payment", { p_company: companyId, p_amount: amount, p_paid_to: paidTo, p_note: note }).abortSignal(signal());
  return error ? { ok: false, message: messageOf(error) } : { ok: true };
}
