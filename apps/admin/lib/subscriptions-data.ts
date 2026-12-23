// A3 «الاشتراكات والباقات». Platform-staff-only (plans_admin/subs_admin RLS: is_platform_staff() grants full
// CRUD on plans/subscriptions, no RPC needed for those). «تسجيل دفعة يدوية» goes through
// record_subscription_payment() (platform ADMIN only — support gets 42501, checked with is_platform_admin()):
// it appends a subscription_payments row and sets the subscription active until the new renewal date
// (docs/briefs/06a, done). The MRR trend reads mrr_snapshots — only the months that actually exist, no
// invented history.
import type { StationSection } from "@fuelos/core";
import { mrrByCurrency, type SubForMrr, type SubStatus } from "./dashboard-rules";
import { errorMessage, normalizeSections } from "@fuelos/core";
import { cents } from "./money";
import { supabase } from "./supabase";

const signal = () => AbortSignal.timeout(20_000);

export type PlanUsage = {
  id: string; code: string; name: string; monthlyPriceCents: bigint; currency: string; perStation: boolean; suggested: StationSection[];
  stationCount: number; userCount: number;
};
export type SubscriptionRow = {
  id: string; stationId: string; stationName: string; planId: string; planName: string; currency: string;
  status: SubStatus; trialEndsAt: string | null; renewsAt: string | null;
};
export type SubscriptionsData = {
  plans: PlanUsage[]; subscriptions: SubscriptionRow[];
  pastDueStations: number; activeTrials: number; paidStations: number; mrrByCurrency: Record<string, bigint>;
  fetchedAt: string;
};

export async function loadSubscriptions(): Promise<SubscriptionsData> {
  const sb = supabase();
  const [plansRes, subsRes, stationsRes, membersRes] = await Promise.all([
    sb.from("plans").select("id, code, name, monthly_price, per_station, features, currency, is_active").eq("is_active", true).order("monthly_price").abortSignal(signal()),
    sb.from("subscriptions").select("id, organization_id, plan_id, status, trial_ends_at, renews_at").abortSignal(signal()),
    sb.from("stations").select("id, name, organization_id").abortSignal(signal()),
    // member count per station; limit 5000 covers any realistic platform size
    sb.from("station_members").select("station_id, user_id").eq("status", "active").limit(5000).abortSignal(signal()),
  ]);
  const failed = [plansRes, subsRes, stationsRes, membersRes].find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);

  const stations = stationsRes.data ?? [];
  const stationsByOrg = new Map<string, typeof stations>();
  for (const s of stations) {
    const arr = stationsByOrg.get(s.organization_id as string);
    if (arr) arr.push(s); else stationsByOrg.set(s.organization_id as string, [s]);
  }
  const usersByStation = new Map<string, Set<string>>();
  for (const m of membersRes.data ?? []) {
    const set = usersByStation.get(m.station_id as string);
    if (set) set.add(m.user_id as string); else usersByStation.set(m.station_id as string, new Set([m.user_id as string]));
  }

  // subscriptions expanded to one row per station they cover (today, 1 org almost always = 1 station; a
  // per_station "شبكة" plan's single subscription naturally covers every station in that organization)
  const subscriptions: SubscriptionRow[] = [];
  // inactive (retired) plans are not in plansRes: look them up so existing subscriptions on them still show
  const planName = new Map((plansRes.data ?? []).map((p) => [p.id as string, p.name as string]));
  const planCurrency = new Map((plansRes.data ?? []).map((p) => [p.id as string, p.currency as string]));
  const unknownPlanIds = [...new Set((subsRes.data ?? []).map((s) => s.plan_id as string).filter((id) => !planName.has(id)))];
  const retiredPlans = unknownPlanIds.length
    ? await sb.from("plans").select("id, name, monthly_price, per_station, currency").in("id", unknownPlanIds).abortSignal(signal())
    : { data: [], error: null };
  if (retiredPlans.error) throw new Error(retiredPlans.error.message);
  for (const p of retiredPlans.data ?? []) { planName.set(p.id as string, p.name as string); planCurrency.set(p.id as string, p.currency as string); }
  for (const s of subsRes.data ?? []) {
    for (const st of stationsByOrg.get(s.organization_id as string) ?? []) {
      subscriptions.push({
        id: s.id, stationId: st.id as string, stationName: st.name as string, planId: s.plan_id,
        planName: planName.get(s.plan_id as string) ?? "", currency: planCurrency.get(s.plan_id as string) ?? "USD", status: s.status as SubStatus,
        trialEndsAt: s.trial_ends_at, renewsAt: s.renews_at,
      });
    }
  }

  const plans: PlanUsage[] = (plansRes.data ?? []).map((p) => {
    const rows = subscriptions.filter((s) => s.planId === p.id && (s.status === "active" || s.status === "trial"));
    const userCount = new Set(rows.flatMap((r) => [...(usersByStation.get(r.stationId) ?? [])])).size;
    return {
      id: p.id, code: p.code, name: p.name, monthlyPriceCents: cents(p.monthly_price), currency: p.currency, perStation: p.per_station,
      suggested: normalizeSections((p.features ?? []) as string[]), stationCount: rows.length, userCount,
    };
  });

  const paidStations = subscriptions.filter((s) => s.status === "active").length;
  const pastDueStations = subscriptions.filter((s) => s.status === "past_due").length;
  const activeTrials = subsRes.data?.filter((s) => s.status === "trial").length ?? 0;

  const planOf = new Map([...(plansRes.data ?? []), ...(retiredPlans.data ?? [])].map((p) => [p.id as string, p]));
  const subsForMrr: SubForMrr[] = (subsRes.data ?? []).map((s) => {
    const plan = planOf.get(s.plan_id as string);
    return {
      status: s.status as SubStatus, planMonthlyPriceCents: cents(plan?.monthly_price ?? "0"),
      perStation: !!plan?.per_station, stationCount: stationsByOrg.get(s.organization_id as string)?.length ?? 1,
      currency: (plan?.currency as string | undefined) ?? "USD",
    };
  });

  return {
    plans, subscriptions,
    pastDueStations, activeTrials, paidStations, mrrByCurrency: mrrByCurrency(subsForMrr),
    fetchedAt: new Date().toISOString(),
  };
}

export async function isPlatformAdmin(): Promise<boolean> {
  const { data, error } = await supabase().rpc("is_platform_admin").abortSignal(signal());
  return !error && data === true;
}

// ---------- MRR trend (mrr_snapshots — one row per org per month, taken on the 1st by pg_cron) ----------
export type MrrMonth = { month: string; currency: string; amountCents: bigint };

export async function loadMrrTrend(): Promise<MrrMonth[]> {
  const { data, error } = await supabase().from("mrr_snapshots").select("month, currency, amount").order("month").abortSignal(signal());
  if (error) throw new Error(error.message);
  // one entry per (month, currency): amounts of different currencies are never added together
  const byKey = new Map<string, MrrMonth>();
  for (const r of data ?? []) {
    const key = `${r.month}|${r.currency}`;
    const cur = byKey.get(key);
    if (cur) cur.amountCents += cents(r.amount);
    else byKey.set(key, { month: r.month as string, currency: r.currency as string, amountCents: cents(r.amount) });
  }
  return [...byKey.values()];
}

// ---------- writes (plans_admin/subs_admin RLS: platform_staff only) ----------
export type Outcome = { ok: true } | { ok: false; message: string };

export type PaymentMethod = "cash" | "transfer" | "card" | "other";
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = { cash: "نقداً", transfer: "حوالة", card: "بطاقة", other: "أخرى" };

export type Payment = { id: string; amountCents: bigint; currency: string; method: PaymentMethod; renewsAt: string; note: string | null; recordedBy: string; createdAt: string };

export async function loadPaymentHistory(subscriptionId: string): Promise<Payment[]> {
  const { data, error } = await supabase().from("subscription_payments")
    .select("id, amount, currency, method, renews_at, note, recorded_by, created_at").eq("subscription_id", subscriptionId)
    .order("created_at", { ascending: false }).abortSignal(signal());
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({
    id: p.id, amountCents: cents(p.amount), currency: p.currency, method: p.method as PaymentMethod, renewsAt: p.renews_at,
    note: p.note, recordedBy: p.recorded_by, createdAt: p.created_at,
  }));
}

const PAYMENT_LOCAL: Record<string, string> = {
  FUELOS_PERMISSION_DENIED: "تسجيل الدفعات متاح لمدير المنصة فقط",
  "42501": "تسجيل الدفعات متاح لمدير المنصة فقط",
  FUELOS_NOT_FOUND: "لم نجد هذا الاشتراك",
};
export async function recordPayment(subscriptionId: string, amount: string, method: PaymentMethod, note: string | null): Promise<Outcome> {
  const { error } = await supabase().rpc("record_subscription_payment", {
    p_subscription: subscriptionId, p_amount: amount, p_method: method, p_note: note,
  }).abortSignal(signal());
  if (!error) return { ok: true };
  const code = error.message?.startsWith("FUELOS_") ? error.message.trim() : error.code === "42501" ? "42501" : undefined;
  return { ok: false, message: (code && PAYMENT_LOCAL[code]) || "تعذّر تسجيل الدفعة — تحقّق من المبلغ وطريقة الدفع" };
}

export async function changeSubscriptionPlan(subscriptionId: string, planId: string): Promise<Outcome> {
  const { error } = await supabase().from("subscriptions").update({ plan_id: planId }).eq("id", subscriptionId).abortSignal(signal());
  return error ? { ok: false, message: "تعذّر تغيير الخطة — حاول مرة أخرى" } : { ok: true };
}

export async function cancelSubscription(subscriptionId: string): Promise<Outcome> {
  const { error } = await supabase().from("subscriptions").update({ status: "cancelled" }).eq("id", subscriptionId).abortSignal(signal());
  return error ? { ok: false, message: "تعذّر الإلغاء — حاول مرة أخرى" } : { ok: true };
}

export async function setPlanPrice(planId: string, price: string): Promise<Outcome> {
  const { error } = await supabase().rpc("admin_set_plan_price", { p_plan: planId, p_price: price }).abortSignal(signal());
  if (!error) return { ok: true };
  const code = error.message?.startsWith("FUELOS_") ? error.message.trim() : error.code === "42501" ? "42501" : undefined;
  return { ok: false, message: errorMessage(code) };
}
