"use client";
// «تعبئاتي» (docs/superpowers/specs/2026-12-25-attendant-sales-design.md).
// «هذه المناوبة» is entirely local (the outbox IS the proof of the sale) — it must never wait for the
// network. The other two tabs call my_fills() and need the server; offline, they say so and the
// current-shift tab stays usable regardless.
import { formatDay, formatLiters, formatMoney, formatTime, nextKeysetCursor, saleStatusLabel, saleStatusTone } from "@fuelos/core";
import { AlertBanner, Button, cx, StatusBadge } from "@fuelos/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { centsToString } from "@/lib/money";
import { loadMyFills, type FillsPeriod } from "@/lib/my-fills-data";
import {
  pendingFillsCount, pendingFillsNote, resolveFillsTabStatus, type MyFillsRow, type MyFillsTotals,
} from "@/lib/my-fills-rules";
import { milliToString } from "@/lib/sale-math";
import { fillStatusLabel, refusedFillsNote, salesOfShift, shiftFillsTotals, type LocalSale } from "@/lib/sales";
import { signedInMember } from "@/lib/session";
import { useOnline } from "@/lib/use-online";
import { useLiveShift, useOutbox } from "@/lib/use-sync";
import type { CurrentMember } from "@/lib/db";
import { WorkerHeader } from "../../worker-header";

type Tab = "shift" | "today" | "30days";
const TABS: [Tab, string][] = [["shift", "هذه المناوبة"], ["today", "اليوم"], ["30days", "آخر 30 يوماً"]];

export default function MyFillsPage() {
  const router = useRouter();
  const [me, setMe] = useState<CurrentMember>();
  const [tab, setTab] = useState<Tab>("shift");
  const online = useOnline();
  const outbox = useOutbox(me?.userId);
  const { shift, loaded: shiftLoaded } = useLiveShift(me?.userId);

  useEffect(() => {
    (async () => {
      const m = await signedInMember();
      if (!m) return router.replace("/");
      setMe(m);
    })();
  }, [router]);

  const outboxRows = [...outbox.byId.values()];
  const shiftSales = shift ? salesOfShift(outboxRows, shift.shiftId) : [];
  const pendingCount = pendingFillsCount(outboxRows);

  return (
    <div className="flex min-h-dvh flex-col bg-surface-muted">
      {me && <WorkerHeader userId={me.userId} name={me.displayName} backHref="/shift" title="تعبئاتي" />}
      <main className="mx-auto flex w-full max-w-[420px] flex-1 flex-col gap-4 p-4">
        <div role="tablist" aria-label="الفترة" className="flex rounded-md border border-border-default bg-surface-card p-1">
          {TABS.map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
              className={cx("h-11 flex-1 rounded-sm text-body-strong-14 transition-colors",
                tab === t ? "bg-brand-primary text-white" : "text-text-secondary")}>
              {label}
            </button>
          ))}
        </div>

        {tab === "shift" ? (
          <ShiftTab sales={shiftSales} loaded={Boolean(me) && shiftLoaded} />
        ) : (
          <ServerTab key={tab} stationId={me?.stationId} period={tab} online={online} pendingCount={pendingCount} />
        )}
      </main>
    </div>
  );
}

// ---------- «هذه المناوبة»: local only, from the outbox — never waits for the network ----------
function ShiftTab({ sales, loaded }: { sales: LocalSale[]; loaded: boolean }) {
  const [openId, setOpenId] = useState<string>();
  const totals = shiftFillsTotals(sales);
  const refusedCount = sales.filter((s) => s.status === "failed_permanent").length;

  // Until the device's own shift/outbox data has actually loaded, `sales` is just the default empty
  // array — showing "no fills yet" here would be a false empty state, not a real answer.
  if (!loaded) {
    return <div aria-busy className="h-40 animate-pulse rounded-lg bg-surface-card" />;
  }

  return (
    <div className="flex flex-col gap-3">
      <SummaryCard fills={totals.fills} liters={formatLiters(milliToString(totals.litersMilli))} amount={formatMoney(centsToString(totals.amountCents))} />
      {refusedCount > 0 && (
        <p className="text-body-small-12 text-status-danger-700">{refusedFillsNote(refusedCount)}</p>
      )}
      {sales.length === 0 ? (
        <p className="rounded-lg bg-surface-card p-4 text-body-regular-14 text-text-secondary">لم تُسجَّل تعبئات في هذه المناوبة بعد</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {sales.map((s) => (
            <li key={s.saleId} className="rounded-lg bg-surface-card shadow-card">
              <button type="button" onClick={() => setOpenId(openId === s.saleId ? undefined : s.saleId)}
                className="flex min-h-11 w-full items-center justify-between gap-2 p-3 text-start">
                <span className="text-body-strong-14">{formatLiters(milliToString(s.litersMilli))} لتر · {formatMoney(centsToString(s.amountCents))}</span>
                <StatusBadge tone={s.status === "sent" ? "success" : s.status === "pending" ? "warning" : "danger"}>
                  {fillStatusLabel(s.status)}
                </StatusBadge>
              </button>
              {openId === s.saleId && (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border-default p-3 text-body-small-12 text-text-secondary">
                  <dt>الوقت</dt><dd>{formatTime(s.createdAt)}</dd>
                  {s.pumpNumber > 0 && (<><dt>المضخة</dt><dd>{s.pumpNumber}</dd></>)}
                  {s.productName && (<><dt>الوقود</dt><dd>{s.productName}</dd></>)}
                  <dt>اللترات</dt><dd>{formatLiters(milliToString(s.litersMilli))}</dd>
                  {s.unitPriceCents > 0n && (<><dt>سعر اللتر</dt><dd>{formatMoney(centsToString(s.unitPriceCents))}</dd></>)}
                  <dt>المبلغ</dt><dd>{formatMoney(centsToString(s.amountCents))}</dd>
                  <dt>الطريقة</dt><dd>{METHOD_LABEL[s.method] ?? s.method}</dd>
                  <dt>الحالة</dt><dd>{fillStatusLabel(s.status)}</dd>
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const METHOD_LABEL: Record<string, string> = { cash: "نقدي", card: "بطاقة", credit: "آجل لشركة", voucher: "قسيمة" };

// ---------- «اليوم» / «آخر 30 يوماً»: my_fills(), needs the server ----------
type ServerState =
  | { status: "loading" }
  | { status: "offline" }
  | { status: "feature_disabled" }
  | { status: "error" }
  | { status: "empty"; totals: MyFillsTotals | null }
  | { status: "ready"; totals: MyFillsTotals | null; rows: MyFillsRow[]; hasMore: boolean };

function ServerTab({ stationId, period, online, pendingCount }: {
  stationId: string | undefined; period: FillsPeriod; online: boolean; pendingCount: number;
}) {
  const [state, setState] = useState<ServerState>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const [reloadTick, setReloadTick] = useState(0);
  // A fast tab switch must not let a slower, older request's answer land after a newer one's.
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!stationId) return;
    const id = ++requestIdRef.current;
    // Effects must not call setState synchronously (react-hooks/set-state-in-effect) — deferred to a
    // microtask, the same way the rest of this screen only ever sets state from a .then()/.catch().
    void Promise.resolve().then(() => {
      if (requestIdRef.current === id) setState({ status: online ? "loading" : "offline" });
    });
    if (!online) return;
    loadMyFills(stationId, period).then(
      (result) => {
        if (requestIdRef.current !== id) return;
        const tabStatus = resolveFillsTabStatus({ online: true, hasError: false, rowCount: result.rows.length });
        setState(tabStatus === "empty"
          ? { status: "empty", totals: result.totals }
          : { status: "ready", totals: result.totals, rows: result.rows, hasMore: result.rows.length === 50 });
      },
      (e: unknown) => {
        if (requestIdRef.current !== id) return;
        const tabStatus = resolveFillsTabStatus({ online: true, hasError: true, errorMessage: e instanceof Error ? e.message : undefined, rowCount: 0 });
        setState({ status: tabStatus === "ready" || tabStatus === "empty" ? "error" : tabStatus });
      },
    );
  }, [stationId, period, online, reloadTick]);

  async function showMore() {
    if (state.status !== "ready" || !state.hasMore || loadingMore || !stationId) return;
    setLoadingMore(true);
    const id = requestIdRef.current; // still the current tab's request — showMore never fires across a tab switch
    try {
      const cursor = nextKeysetCursor(state.rows.map((r) => ({ at: r.filledAt, id: r.saleId })));
      const next = await loadMyFills(stationId, period, cursor ? { beforeAt: cursor.beforeAt, beforeId: cursor.beforeId } : undefined);
      if (requestIdRef.current !== id) return;
      setState((prev) => prev.status === "ready"
        ? { ...prev, rows: [...prev.rows, ...next.rows], hasMore: next.rows.length === 50 }
        : prev);
    } catch {
      // the button just stays clickable again — the page already shown is not lost
    } finally {
      setLoadingMore(false);
    }
  }

  if (state.status === "loading") {
    return <div aria-busy className="h-40 animate-pulse rounded-lg bg-surface-card" />;
  }
  if (state.status === "offline") {
    return <AlertBanner tone="warning" title="هذه القائمة تحتاج اتصالاً بالإنترنت">يمكنك متابعة «هذه المناوبة» دون اتصال.</AlertBanner>;
  }
  if (state.status === "feature_disabled") {
    return <AlertBanner tone="info" title="المبيعات غير مفعّلة لمحطتك" />;
  }
  if (state.status === "error") {
    return (
      <AlertBanner tone="danger" title="تعذّر تحميل التعبئات" action={<Button variant="secondary" onClick={() => setReloadTick((t) => t + 1)}>إعادة المحاولة</Button>}>
        حاول مرة أخرى، وإن تكرر الخطأ فاتصل بالمدير.
      </AlertBanner>
    );
  }

  const totals = state.totals;
  return (
    <div className="flex flex-col gap-3">
      <SummaryCard fills={totals?.fills ?? 0} liters={formatLiters(totals?.liters ?? "0")} amount={formatMoney(totals?.amount ?? "0")} />
      {pendingCount > 0 && (
        <p className="text-body-small-12 text-status-warning-700">{pendingFillsNote(pendingCount)}</p>
      )}
      {state.status === "empty" ? (
        <p className="rounded-lg bg-surface-card p-4 text-body-regular-14 text-text-secondary">لا توجد تعبئات في هذه الفترة</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {state.rows.map((r) => (
              <li key={r.saleId} className="rounded-lg bg-surface-card shadow-card">
                <button type="button" onClick={() => setOpenId(openId === r.saleId ? undefined : r.saleId)}
                  className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 p-3 text-start">
                  <span className="min-w-0 text-body-small-12 text-text-secondary">{formatDay(r.filledAt)} {formatTime(r.filledAt)}</span>
                  <span className="min-w-0 truncate text-body-strong-14">{formatLiters(r.liters)} لتر · {formatMoney(r.amount)}</span>
                  <StatusBadge tone={saleStatusTone(r.status)}>{saleStatusLabel(r.status)}</StatusBadge>
                </button>
                {openId === r.saleId && (
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border-default p-3 text-body-small-12 text-text-secondary">
                    <dt>الوقت</dt><dd>{formatDay(r.filledAt)} {formatTime(r.filledAt)}</dd>
                    <dt>المضخة</dt><dd>{r.pumpNumber}</dd>
                    <dt>الوقود</dt><dd>{r.productName}</dd>
                    <dt>اللترات</dt><dd>{formatLiters(r.liters)}</dd>
                    <dt>سعر اللتر</dt><dd>{formatMoney(r.unitPrice)}</dd>
                    <dt>المبلغ</dt><dd>{formatMoney(r.amount)}</dd>
                    <dt>الطريقة</dt><dd>{METHOD_LABEL[r.method] ?? r.method}</dd>
                    {r.companyName && (<><dt>الشركة</dt><dd>{r.companyName}</dd></>)}
                    {r.invoiceNumber !== null && (<><dt>رقم الفاتورة</dt><dd>{r.invoiceNumber}</dd></>)}
                    <dt>الحالة</dt><dd>{saleStatusLabel(r.status)}</dd>
                  </dl>
                )}
              </li>
            ))}
          </ul>
          {state.hasMore && (
            <Button variant="secondary" disabled={loadingMore} onClick={showMore}>
              {loadingMore ? "جارٍ التحميل…" : "تحميل المزيد"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function SummaryCard({ fills, liters, amount }: { fills: number; liters: string; amount: string }) {
  return (
    <section className="grid grid-cols-3 gap-2 rounded-lg bg-surface-card p-4 shadow-card">
      <SummaryItem label="التعبئات" value={String(fills)} />
      <SummaryItem label="اللترات" value={liters} />
      <SummaryItem label="المبلغ" value={amount} />
    </section>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <span className="text-number-m-18">{value}</span>
      <span className="text-label-11 text-text-secondary">{label}</span>
    </div>
  );
}
