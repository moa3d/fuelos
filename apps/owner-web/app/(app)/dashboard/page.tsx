"use client";
// O1 — لوحة القيادة (design/screens/O1.png). Most critical first: alerts, then KPIs, then detail.
// Amounts come from the server (shift_summary, tank_book_levels, approvals, ledger); see lib/dashboard.ts.
import { fillsTextGenitive, formatDay, formatMoney, formatNumber, formatTime, FEATURE_DISABLED_MESSAGE, retryRead } from "@fuelos/core";
import { AlertBanner, Button, cx, StatusBadge, type BadgeTone } from "@fuelos/ui";
import { useEffect, useRef, useState } from "react";
import { MeterPhotos, type DisplayShot } from "@/components/MeterPhotos";
import {
  cents, centsStr, loadDashboard, type Approval, type DashboardData, type Period, type ShiftRow, type TankRow,
} from "@/lib/dashboard";
import { loadShiftPhotos, signPaths, type ShiftPhotos } from "@/lib/photos-data";
import { loadRecentShifts, type RecentShift } from "@/lib/recent-shifts-data";
import { useOffice } from "../office-context";
import { AttendantSalesSection } from "./attendant-sales-section";
import { DailyChart } from "./daily-chart";
import { StationStatusCard } from "./station-status-card";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; data: DashboardData };

const PERIODS: [Period, string][] = [["today", "اليوم"], ["yesterday", "أمس"], ["week", "آخر 7 أيام"], ["month", "هذا الشهر"]];
const PERIOD_WORD: Record<Period, string> = { today: "اليوم", yesterday: "أمس", week: "آخر 7 أيام", month: "هذا الشهر" };

export default function DashboardPage() {
  const { current, hasSection } = useOffice();
  const [period, setPeriod] = useState<Period>("today");
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const canSeeFinance = current.role === "owner" || current.role === "accountant";
  const salesOn = hasSection("sales");
  const inventoryOn = hasSection("inventory");
  const accountingOn = hasSection("accounting");
  // track last successful load to skip redundant focus-triggered reloads (#27)
  const lastLoadRef = useRef<{ at: number; period: Period; stationId: string } | null>(null);

  useEffect(() => {
    let alive = true;
    retryRead(() => loadDashboard(current.stationId, period), { retries: 1, delayMs: 2000 }).then(
      (data) => {
        if (alive) {
          setLoad({ status: "ready", data });
          lastLoadRef.current = { at: Date.now(), period, stationId: current.stationId };
        }
      },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [current.stationId, period, tick]);

  // refresh when the tab gets focus again — but skip if the data is fresh (< 30 s) and the period is unchanged
  useEffect(() => {
    const onFocus = () => {
      const last = lastLoadRef.current;
      if (last && last.period === period && last.stationId === current.stationId && Date.now() - last.at < 30_000) return;
      setTick((t) => t + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [period, current.stationId]);

  function refresh() {
    setLoad({ status: "loading" });
    setTick((t) => t + 1);
  }

  const money = (v: string | number | bigint) => formatMoney(typeof v === "bigint" ? centsStr(v) : String(v), current.currencyLabel);

  return (
    <div className="mx-auto flex max-w-[1152px] flex-col gap-6">
      <StationStatusCard key={current.stationId} stationId={current.stationId} />

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-display-32">لوحة القيادة</h1>
          <p className="text-body-regular-14 text-text-secondary">
            {load.status === "ready" ? periodText(load.data.period) : "…"}
            {load.status === "ready" && ` · آخر تحديث ${formatTime(load.data.fetchedAt)} · من الخادم`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="الفترة" className="flex rounded-md border border-border-default bg-surface-card p-1">
            {PERIODS.map(([p, label]) => (
              <button key={p} role="tab" aria-selected={period === p}
                onClick={() => { if (p !== period) { setLoad({ status: "loading" }); setPeriod(p); } }}
                className={cx("h-9 rounded-sm px-4 text-body-strong-14", period === p ? "bg-brand-primary text-white" : "text-text-secondary")}>
                {label}
              </button>
            ))}
          </div>
          <Button variant="secondary" onClick={refresh}>تحديث</Button>
        </div>
      </header>

      {load.status === "loading" && <DashboardSkeleton />}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل لوحة القيادة" action={<Button variant="secondary" onClick={refresh}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      )}

      {load.status === "ready" && (
        <>
          <Alerts data={load.data} money={money} salesOn={salesOn} inventoryOn={inventoryOn} />
          <Kpis data={load.data} money={money} canSeeFinance={canSeeFinance} period={period}
            salesOn={salesOn} accountingOn={accountingOn} />

          {salesOn ? (
            <AttendantSalesSection stationId={current.stationId} from={load.data.period.from} to={load.data.period.to} money={money} />
          ) : (
            <section className="rounded-lg bg-surface-muted p-6">
              <h2 className="mb-3 text-heading-h2-20">مبيعات العمال</h2>
              <SectionLockedNote />
            </section>
          )}

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="rounded-lg bg-surface-card p-6 shadow-card lg:col-span-2">
              <div className="mb-4 flex items-baseline justify-between">
                <h2 className="text-heading-h2-20">المبيعات اليومية</h2>
                <span className="text-body-small-12 text-text-secondary">باللتر · 15 يوماً حتى نهاية الفترة · من قراءات العدادات</span>
              </div>
              {salesOn ? (
                <DailyChart rows={load.data.daily} endDay={load.data.chartEndDay} />
              ) : (
                <SectionLockedNote />
              )}
            </section>
            {inventoryOn ? (
              <Tanks tanks={load.data.tanks} />
            ) : (
              <section className="rounded-lg bg-surface-muted p-6">
                <h2 className="mb-3 text-heading-h2-20">الخزانات</h2>
                <SectionLockedNote />
              </section>
            )}
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <RecentOps approvals={load.data.approvals} money={money} />
            {salesOn ? (
              <Shifts shifts={load.data.shifts} total={load.data.shiftsCount} money={money} />
            ) : (
              <section className="rounded-lg bg-surface-muted p-6">
                <h2 className="mb-3 text-heading-h2-20">المناوبات</h2>
                <SectionLockedNote />
              </section>
            )}
          </div>

          {salesOn && <RecentShiftsSection key={current.stationId} stationId={current.stationId} money={money} />}
        </>
      )}
    </div>
  );
}

/** One day: «الأحد 27 سبتمبر»; longer periods: «21 سبتمبر – 27 سبتمبر» (station time zone). */
function periodText(p: { from: string; to: string; timezone: string }): string {
  const last = new Date(Date.parse(p.to) - 1);
  const oneDay = Date.parse(p.to) - Date.parse(p.from) <= 25 * 3_600_000;
  const fmt = (d: Date, withWeekday: boolean) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", {
    timeZone: p.timezone, day: "numeric", month: "long", ...(withWeekday ? { weekday: "long" } : {}),
  }).format(d).replace("،", "");
  return oneDay ? fmt(new Date(p.from), true) : `${fmt(new Date(p.from), false)} – ${fmt(last, false)}`;
}

// ---------- alerts: the riskiest first ----------
function Alerts({ data, money, salesOn, inventoryOn }: {
  data: DashboardData; money: (v: bigint) => string; salesOn: boolean; inventoryOn: boolean;
}) {
  const items: { tone: "danger" | "warning"; title: string; body: string; weight: number }[] = [];
  if (salesOn) {
    for (const a of data.approvals.filter((x) => x.status === "pending")) {
      if (a.type === "shift_close") {
        const diff = cents(a.payload.cash_diff as string | number | null);
        if (diff !== 0n) items.push({
          tone: "danger", weight: Number((diff < 0n ? -diff : diff) / 100n) + 1e9,
          title: `فرق صندوق ${money(diff)}`,
          body: `مناوبة ${a.requestedBy} · بانتظار اعتمادك`,
        });
      } else if (a.type === "credit_over_limit") {
        items.push({
          tone: "warning", weight: 5e8,
          title: "بيع آجل فوق الحد",
          body: `${String(a.payload.company ?? "")} · ${money(cents(a.payload.amount as string | number))} · بانتظار موافقتك`,
        });
      }
    }
  }
  if (inventoryOn) {
    for (const t of data.tanks.filter((x) => x.bookPct < x.minPct)) {
      items.push({
        tone: "warning", weight: 1e8 - t.bookPct,
        title: `${t.product}: ${formatNumber(t.bookPct)}% من سعة ${t.name}`,
        body: `حسب المخزون الدفتري${t.lastDipAt ? ` · آخر قياس ${formatTime(t.lastDipAt)}` : ""} · اطلب توريداً`,
      });
    }
  }
  if (items.length === 0) return null;
  const top = items.sort((a, b) => b.weight - a.weight).slice(0, 3);
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {top.map((i) => (
        <AlertBanner key={i.title} tone={i.tone} title={i.title}>{i.body}</AlertBanner>
      ))}
    </div>
  );
}

// ---------- KPIs (all from dashboard_summary) ----------
function Kpis({ data, money, canSeeFinance, period, salesOn, accountingOn }: {
  data: DashboardData; money: (v: string | number | bigint) => string; canSeeFinance: boolean; period: Period;
  salesOn: boolean; accountingOn: boolean;
}) {
  const s = data.summary;
  const openFills = cents(s.recorded_open_fills);
  const finance = accountingOn && canSeeFinance && s.estimated_profit !== null;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {salesOn ? (
        <Kpi title={`المبيعات · ${PERIOD_WORD[period]}`} value={money(s.meter_sales)}
          note={`${formatNumber(Math.round(Number(s.liters)))} لتر من العدادات${openFills > 0n ? ` · + ${money(openFills)} في ${fillsTextGenitive(s.recorded_open_fills_count)} على مضخات مفتوحة` : ""}`} />
      ) : <SectionLockedKpi title={`المبيعات · ${PERIOD_WORD[period]}`} />}
      {!accountingOn ? (
        <SectionLockedKpi title="الربح التقديري" />
      ) : finance ? (
        <Kpi title="الربح التقديري" badge={s.profit_complete ? undefined : <StatusBadge tone="info">تقديري</StatusBadge>}
          value={money(s.estimated_profit!)}
          note={s.profit_complete ? "كل المناوبات معتمدة وتكاليف التوريد مكتملة"
            : "يكتمل بعد اعتماد كل المناوبات وإدخال تكلفة كل توريد"} />
      ) : <LockedKpi title="الربح التقديري" />}
      {salesOn ? (
        <Kpi title="النقد المتوقع" value={money(s.expected_cash)}
          note={s.shifts_total === 0 ? "لا توجد مناوبات" : `${s.shifts_closed} من ${s.shifts_total} مناوبات مغلقة`} />
      ) : <SectionLockedKpi title="النقد المتوقع" />}
      {!accountingOn ? (
        <SectionLockedKpi title="الديون المستحقة" />
      ) : finance && s.receivables !== null ? (
        <Kpi title="الديون المستحقة" value={money(s.receivables)}
          note={s.overdue_companies ? `${s.overdue_companies} شركات متأخرة في السداد` : "لا توجد شركات متأخرة"}
          alert={(s.overdue_companies ?? 0) > 0} />
      ) : <LockedKpi title="الديون المستحقة" />}
    </div>
  );
}

function Kpi({ title, value, note, badge, alert }: { title: string; value: string; note: string; badge?: React.ReactNode; alert?: boolean }) {
  return (
    <section className={cx("flex flex-col gap-2 rounded-lg bg-surface-card p-5 shadow-card", alert && "ring-1 ring-status-danger")}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body-strong-14 text-text-secondary">{title}</h2>{badge}
      </div>
      <p className={cx("text-number-xl-32", alert && "text-status-danger-700")}>{value}</p>
      <p className="text-body-small-12 text-text-secondary">{note}</p>
    </section>
  );
}

/** Don't hide, explain: the shift manager sees the card and who can see it. */
function LockedKpi({ title }: { title: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg bg-surface-muted p-5">
      <h2 className="text-body-strong-14 text-text-secondary">{title}</h2>
      <p className="text-body-regular-14 text-text-secondary">متاح لصاحب المحطة والمحاسب فقط</p>
    </section>
  );
}

/** Section is off for this station — show the FEATURE_DISABLED_MESSAGE instead of zeroes. */
function SectionLockedKpi({ title }: { title: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg bg-surface-muted p-5">
      <h2 className="text-body-strong-14 text-text-secondary">{title}</h2>
      <p className="text-body-regular-14 text-text-secondary">{FEATURE_DISABLED_MESSAGE}</p>
    </section>
  );
}

/** Inline lock note for widget bodies (chart area, tank area, etc.). */
function SectionLockedNote() {
  return (
    <p className="text-body-regular-14 text-text-secondary">{FEATURE_DISABLED_MESSAGE}</p>
  );
}

// ---------- tanks ----------
function Tanks({ tanks }: { tanks: TankRow[] }) {
  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card">
      <h2 className="mb-4 text-heading-h2-20">الخزانات</h2>
      {tanks.length === 0 ? (
        <p className="text-body-regular-14 text-text-secondary">لا توجد خزانات مفعّلة.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {tanks.map((t) => {
            const low = t.bookPct < t.minPct;
            return (
              <li key={t.tankId} className="rounded-md border border-border-default p-4">
                <div className="flex items-baseline justify-between">
                  <div>
                    <p className="text-body-strong-14">{t.product}</p>
                    <p className="text-body-small-12 text-text-secondary">{t.name} · سعة {formatNumber(t.capacityL)} لتر</p>
                  </div>
                  <p className={cx("text-number-m-18", low && "text-status-warning-700")}>{formatNumber(t.bookPct)}%</p>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted">
                  <div className={cx("h-full rounded-full", low ? "bg-status-warning" : "bg-brand-primary")}
                    style={{ width: `${Math.max(0, Math.min(100, t.bookPct))}%` }} />
                </div>
                <div className="mt-2 flex justify-between text-body-small-12 text-text-secondary">
                  <span>دفتري {formatNumber(Math.round(t.bookL))} لتر</span>
                  <span>{t.lastDipAt ? `آخر قياس ${formatTime(t.lastDipAt)}` : "لا يوجد قياس فعلي"}</span>
                </div>
                {low && <p className="mt-1 text-body-small-12 text-status-warning-700">⚠ أقل من الحد الأدنى ({formatNumber(t.minPct)}%)</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------- recent critical operations (approval requests) ----------
const APPROVAL_LABEL: Record<Approval["type"], string> = {
  shift_close: "إغلاق مناوبة", credit_over_limit: "بيع آجل فوق الحد", stock_adjustment: "تسوية مخزون", shift_reopen: "إعادة فتح مناوبة",
};
const APPROVAL_STATUS: Record<Approval["status"], [BadgeTone, string]> = {
  pending: ["warning", "بانتظار موافقة"], approved: ["success", "معتمدة"], rejected: ["danger", "مرفوضة"],
};

function RecentOps({ approvals, money }: { approvals: Approval[]; money: (v: bigint) => string }) {
  const rows = approvals.slice(0, 6);
  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card lg:col-span-2">
      <h2 className="mb-4 text-heading-h2-20">آخر العمليات الحرجة</h2>
      {rows.length === 0 ? (
        <p className="text-body-regular-14 text-text-secondary">لا توجد طلبات موافقة بعد.</p>
      ) : (
        <table className="w-full text-body-regular-14">
          <thead>
            <tr className="bg-surface-muted text-body-small-12 text-text-secondary">
              <th className="rounded-s-md p-3 text-start font-semibold">الوقت</th>
              <th className="p-3 text-start font-semibold">العملية</th>
              <th className="p-3 text-start font-semibold">المسؤول</th>
              <th className="p-3 text-end font-semibold">القيمة</th>
              <th className="rounded-e-md p-3 text-start font-semibold">الحالة</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => {
              const value = a.type === "shift_close" ? cents(a.payload.cash_diff as string | number | null)
                : a.type === "credit_over_limit" ? cents(a.payload.amount as string | number) : null;
              const [tone, label] = APPROVAL_STATUS[a.status];
              return (
                <tr key={a.id} className="border-t border-border-default">
                  <td className="p-3 text-text-secondary">{formatTime(a.createdAt)}</td>
                  <td className="p-3 font-semibold">
                    {APPROVAL_LABEL[a.type]}{a.type === "credit_over_limit" && a.payload.company ? ` · ${String(a.payload.company)}` : ""}
                  </td>
                  <td className="p-3 text-text-secondary">{a.requestedBy}</td>
                  <td className={cx("p-3 text-end font-semibold", value !== null && value < 0n && "text-status-danger-700")}>
                    {value === null ? "—" : money(value)}
                  </td>
                  <td className="p-3"><StatusBadge tone={tone}>{label}</StatusBadge></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ---------- shifts of the day ----------
const SHIFT_STATUS: Record<ShiftRow["status"], [BadgeTone, string]> = {
  open: ["info", "مفتوحة"], submitted: ["warning", "بانتظار الاعتماد"], approved: ["success", "معتمدة"],
  rejected: ["danger", "مرفوضة"], reopened: ["warning", "أعيد فتحها"],
};

function Shifts({ shifts, total, money }: { shifts: ShiftRow[]; total: number; money: (v: bigint) => string }) {
  const closed = shifts.filter((s) => s.status === "submitted" || s.status === "approved").length;
  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-heading-h2-20">المناوبات</h2>
        {shifts.length > 0 && <StatusBadge tone="success">{closed} مغلقة</StatusBadge>}
      </div>
      {shifts.length === 0 ? (
        <p className="text-body-regular-14 text-text-secondary">لا توجد مناوبات في هذا اليوم.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border-default">
          {shifts.map((s) => {
            const [tone, label] = SHIFT_STATUS[s.status];
            const diff = s.cashDiff === null ? null : cents(s.cashDiff);
            return (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span className="flex h-9 min-w-9 items-center justify-center rounded-md bg-surface-muted px-2 text-body-strong-14">
                  {s.pumps.join("·")}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-strong-14">{s.attendantName}</p>
                  <p className="truncate text-body-small-12 text-text-secondary">
                    {s.products.join(" · ")} · {formatTime(s.opened_at)}{s.closed_at ? ` – ${formatTime(s.closed_at)}` : ""}
                    {diff !== null && diff !== 0n ? ` · فرق ${money(diff)}` : ""}
                  </p>
                </div>
                <StatusBadge tone={tone}>{label}</StatusBadge>
              </li>
            );
          })}
        </ul>
      )}
      {total > shifts.length && (
        <p className="mt-2 text-body-small-12 text-text-secondary">أحدث {shifts.length} من {total} مناوبة في هذه الفترة</p>
      )}
    </section>
  );
}

// ---------- آخر المناوبات: every status, independent of the period filter above, paginated 10 at a time ----------
type RecentLoad = { status: "loading" } | { status: "error" } | { status: "ready"; shifts: RecentShift[]; hasMore: boolean; fetchedAt: string };

function RecentShiftsSection({ stationId, money }: { stationId: string; money: (v: bigint) => string }) {
  const [load, setLoad] = useState<RecentLoad>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);

  // No synchronous setLoad(loading) here: the parent renders this with key={stationId} (see DashboardPage), so
  // a station switch remounts this section fresh with its own initial "loading" state instead.
  useEffect(() => {
    let alive = true;
    loadRecentShifts(stationId, 0).then(
      ({ shifts, hasMore, fetchedAt }) => { if (alive) setLoad({ status: "ready", shifts, hasMore, fetchedAt }); },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [stationId]);

  function retry() {
    setLoad({ status: "loading" });
    loadRecentShifts(stationId, 0).then(
      ({ shifts, hasMore, fetchedAt }) => setLoad({ status: "ready", shifts, hasMore, fetchedAt }),
      () => setLoad({ status: "error" }),
    );
  }

  async function showMore() {
    if (load.status !== "ready" || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await loadRecentShifts(stationId, load.shifts.length);
      setLoad((prev) => prev.status === "ready"
        ? { status: "ready", shifts: [...prev.shifts, ...next.shifts], hasMore: next.hasMore, fetchedAt: next.fetchedAt }
        : prev);
    } catch {
      // the "عرض المزيد" button itself just stays clickable again — the list already shown isn't lost
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card">
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="text-heading-h2-20">آخر المناوبات</h2>
        {load.status === "ready" && <span className="text-body-small-12 text-text-secondary">آخر تحديث {formatTime(load.fetchedAt)} · من الخادم</span>}
      </div>

      {load.status === "loading" && (
        <div aria-busy className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => <span key={i} className="h-28 animate-pulse rounded-lg bg-surface-muted" />)}
        </div>
      )}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل المناوبات" action={<Button variant="secondary" onClick={retry}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      )}
      {load.status === "ready" && load.shifts.length === 0 && (
        <p className="text-body-regular-14 text-text-secondary">لا مناوبات بعد.</p>
      )}
      {load.status === "ready" && load.shifts.length > 0 && (
        <>
          <ul className="flex flex-col gap-4">
            {load.shifts.map((s) => <ShiftCard key={s.id} s={s} money={money} />)}
          </ul>
          {load.hasMore && (
            <Button variant="secondary" className="mt-4" disabled={loadingMore} onClick={showMore}>
              {loadingMore ? "جارٍ التحميل…" : "عرض المزيد"}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

/** Mounts its photo fetch only once the card actually scrolls into view, so opening the dashboard never fires
 * 10 photo queries at once for a page the owner may not even scroll to. */
function useInView<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (inView || !ref.current) return;
    const obs = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setInView(true); }, { rootMargin: "200px" });
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [inView]);
  return [ref, inView];
}

type PhotosLoad = { status: "loading" } | { status: "error" } | ShiftPhotos & { status: "ready" };

function ShiftCard({ s, money }: { s: RecentShift; money: (v: bigint) => string }) {
  const [ref, inView] = useInView<HTMLLIElement>();
  const [photos, setPhotos] = useState<PhotosLoad>({ status: "loading" });
  const retried = useRef(new Set<string>());
  const [tone, label] = SHIFT_STATUS[s.status];
  const showNumbers = s.status === "submitted" || s.status === "approved";

  useEffect(() => {
    if (!inView) return;
    let alive = true;
    loadShiftPhotos(s.legs.map((l) => l.legId)).then(
      (p) => { if (alive) setPhotos({ status: "ready", ...p }); },
      () => { if (alive) setPhotos({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [inView, s.legs]);

  async function retryUrl(path: string) {
    if (retried.current.has(path)) return;
    retried.current.add(path);
    const fresh = await signPaths([path]).catch(() => new Map<string, string>());
    const url = fresh.get(path);
    if (!url) return;
    setPhotos((prev) => (prev.status === "ready" ? { ...prev, urls: new Map(prev.urls).set(path, url) } : prev));
  }

  function shotsFor(legId: string): DisplayShot[] {
    if (photos.status !== "ready") return [];
    return photos.shots.filter((sh) => sh.legId === legId).map((sh) => ({ ...sh, url: photos.urls.get(sh.path) }));
  }

  return (
    <li ref={ref} className="rounded-md border border-border-default p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-body-strong-14">{s.attendantName}</p>
          <p className="text-body-small-12 text-text-secondary">
            {formatDay(s.openedAt)} · {formatTime(s.openedAt)}{s.closedAt ? ` – ${formatTime(s.closedAt)}` : ""}
          </p>
        </div>
        <StatusBadge tone={tone}>{label}</StatusBadge>
      </div>

      {showNumbers && (s.litersL !== null || s.amountCents !== null) && (
        <p className="mt-2 text-body-small-12 text-text-secondary">
          {s.litersL !== null && `${formatNumber(s.litersL, 1)} لتر`}
          {s.litersL !== null && s.amountCents !== null && " · "}
          {s.amountCents !== null && money(s.amountCents)}
        </p>
      )}

      {s.legs.length > 0 && (
        <div className="mt-3 flex flex-col gap-3">
          {inView ? (
            photos.status === "loading" ? <span className="block h-24 w-24 animate-pulse rounded-md bg-surface-muted" /> :
            photos.status === "error" ? <p className="text-body-small-12 text-status-danger-700">تعذّر تحميل الصور</p> :
            s.legs.map((l) => (
              <div key={l.legId}>
                <p className="mb-1 text-label-11 text-text-secondary">مضخة {l.pumpNumber}</p>
                <MeterPhotos pumpNumber={l.pumpNumber} shots={shotsFor(l.legId)} onRetry={retryUrl} />
              </div>
            ))
          ) : (
            <span className="block h-6 w-32 rounded-md bg-surface-muted" />
          )}
        </div>
      )}
    </li>
  );
}

function DashboardSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <span key={i} className="h-32 animate-pulse rounded-lg bg-surface-muted" />)}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <span className="h-80 animate-pulse rounded-lg bg-surface-muted lg:col-span-2" />
        <span className="h-80 animate-pulse rounded-lg bg-surface-muted" />
      </div>
    </div>
  );
}
