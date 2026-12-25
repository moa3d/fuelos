"use client";
// O1 «مبيعات العمال» (docs/superpowers/specs/2026-12-25-attendant-sales-design.md). Loads on its own,
// following exactly the dashboard's own period — if it fails, the rest of the dashboard stays up, with
// its own retry here. A fast period switch must never let a slower, older answer land over a newer one
// (latestResult, @fuelos/core) — the same guard the fills panel below uses for its own loads.
import { formatLiters, formatTime, latestResult, saleStatusLabel, saleStatusTone } from "@fuelos/core";
import { AlertBanner, Button, cx, StatusBadge } from "@fuelos/ui";
import { useEffect, useRef, useState } from "react";
import { loadAttendantFillsPage, loadAttendantTotals } from "@/lib/attendant-sales-data";
import { absLitersString, unrecordedClass, type AttendantFillRow, type AttendantTotalRow } from "@/lib/attendant-sales-rules";

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "empty" }
  | { status: "ready"; rows: AttendantTotalRow[] };

export function AttendantSalesSection({ stationId, from, to, money }: {
  stationId: string; from: string; to: string; money: (v: string) => string;
}) {
  const [shown, setShown] = useState<{ id: number; value: Load }>();
  const requestIdRef = useRef(0);
  const [openAttendant, setOpenAttendant] = useState<string>();

  function fetchNow() {
    const id = ++requestIdRef.current;
    loadAttendantTotals(stationId, from, to).then(
      (rows) => setShown((prev) => latestResult(prev, { id, value: rows.length === 0 ? { status: "empty" } : { status: "ready", rows } })),
      () => setShown((prev) => latestResult(prev, { id, value: { status: "error" } })),
    );
    return id;
  }

  useEffect(() => {
    const id = fetchNow();
    // Effects must not call setState synchronously (react-hooks/set-state-in-effect) — deferred to a
    // microtask, same as every other setState in this file.
    void Promise.resolve().then(() => {
      setShown((prev) => latestResult(prev, { id, value: { status: "loading" } }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchNow closes over stationId/from/to itself
  }, [stationId, from, to]);

  function retry() {
    const id = fetchNow();
    setShown({ id, value: { status: "loading" } });
  }

  const load: Load = shown?.value ?? { status: "loading" };

  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card">
      <h2 className="mb-1 text-heading-h2-20">مبيعات العمال</h2>
      <p className="mb-4 text-body-small-12 text-text-secondary">
        «غير مسجّل» موجب يعني لترات باعها العامل ولم تُسجَّل بعد؛ سالب يعني تسجيلاً أكثر من قراءة العداد — عادة تصحيح لاحق، وليس بالضرورة خطأ.
      </p>

      {load.status === "loading" && (
        <div aria-busy className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => <span key={i} className="h-14 animate-pulse rounded-md bg-surface-muted" />)}
        </div>
      )}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل مبيعات العمال" action={<Button variant="secondary" onClick={retry}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      )}
      {load.status === "empty" && <p className="text-body-regular-14 text-text-secondary">لا توجد مناوبات في هذه الفترة</p>}
      {load.status === "ready" && (
        <div className="flex flex-col gap-2">
          <div className="hidden grid-cols-5 gap-2 border-b border-border-default pb-2 text-body-small-12 text-text-secondary md:grid">
            <span>العامل</span><span>التعبئات</span><span>اللترات</span><span>غير مسجّل</span><span>المبلغ</span>
          </div>
          {load.rows.map((r) => (
            <div key={r.attendantId} className="rounded-md border border-border-default p-3 md:border-0 md:border-b md:p-2">
              <div className="flex flex-col gap-2 md:grid md:grid-cols-5 md:items-center">
                <button type="button" onClick={() => setOpenAttendant(openAttendant === r.attendantId ? undefined : r.attendantId)}
                  className="flex min-h-11 flex-wrap items-center gap-2 text-start text-body-strong-14">
                  {r.displayName}
                  {r.openShifts > 0 && <StatusBadge tone="info">مناوبة مفتوحة</StatusBadge>}
                  {!r.isActive && <StatusBadge tone="warning">غير نشط</StatusBadge>}
                </button>
                <span className="text-body-regular-14">{r.fills}</span>
                <span className="text-body-regular-14">{formatLiters(r.soldLiters)}</span>
                <UnrecordedCell value={r.unrecordedLiters} openShifts={r.openShifts} />
                <span className="text-body-strong-14">{money(r.soldAmount)}</span>
              </div>
              {openAttendant === r.attendantId && (
                <AttendantFillsPanel stationId={stationId} attendantId={r.attendantId} from={from} to={to} money={money} />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function UnrecordedCell({ value, openShifts }: { value: string; openShifts: number }) {
  const cls = unrecordedClass(value);
  const text = cls === "zero" ? "0" : cls === "negative" ? `مسجّل أكثر من العداد بـ ${formatLiters(absLitersString(value))}` : formatLiters(value);
  return (
    <div className="flex flex-col">
      <span className={cx("text-body-regular-14", cls === "negative" && "text-status-info-700", cls === "positive" && "text-status-warning-700")}>{text}</span>
      {openShifts > 0 && <span className="text-label-11 text-text-secondary">تكتمل بعد الإغلاق</span>}
    </div>
  );
}

// ---------- side panel: one attendant's fills, paginated ----------
type PanelLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "empty" }
  | { status: "ready"; rows: AttendantFillRow[]; hasMore: boolean };

function AttendantFillsPanel({ stationId, attendantId, from, to, money }: {
  stationId: string; attendantId: string; from: string; to: string; money: (v: string) => string;
}) {
  const [load, setLoad] = useState<PanelLoad>({ status: "loading" });
  const [loadingMore, setLoadingMore] = useState(false);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const id = ++requestIdRef.current;
    void Promise.resolve().then(() => { if (requestIdRef.current === id) setLoad({ status: "loading" }); });
    loadAttendantFillsPage(stationId, attendantId, from, to).then(
      ({ rows, hasMore }) => { if (requestIdRef.current === id) setLoad(rows.length === 0 ? { status: "empty" } : { status: "ready", rows, hasMore }); },
      () => { if (requestIdRef.current === id) setLoad({ status: "error" }); },
    );
  }, [stationId, attendantId, from, to]);

  async function showMore() {
    if (load.status !== "ready" || !load.hasMore || loadingMore) return;
    setLoadingMore(true);
    const id = requestIdRef.current;
    try {
      const last = load.rows.at(-1)!;
      const next = await loadAttendantFillsPage(stationId, attendantId, from, to, { beforeAt: last.filledAt, beforeId: last.saleId });
      if (requestIdRef.current !== id) return;
      setLoad((prev) => (prev.status === "ready" ? { status: "ready", rows: [...prev.rows, ...next.rows], hasMore: next.hasMore } : prev));
    } catch {
      // the button just stays clickable again — the rows already shown are kept
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="mt-2 rounded-md bg-surface-muted p-3">
      {load.status === "loading" && <div aria-busy className="h-20 animate-pulse rounded-md bg-surface-card" />}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل التعبئات" action={<Button variant="secondary" onClick={() => setLoad({ status: "loading" })}>إعادة المحاولة</Button>} />
      )}
      {load.status === "empty" && <p className="text-body-small-12 text-text-secondary">لا توجد تعبئات في هذه الفترة</p>}
      {load.status === "ready" && (
        <>
          <ul className="flex flex-col gap-2">
            {load.rows.map((r) => (
              <li key={r.saleId} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-card p-2 text-body-small-12">
                <span>{formatTime(r.filledAt)} · مضخة {r.pumpNumber} · {r.productName}{r.companyName ? ` · ${r.companyName}` : ""}</span>
                <span className="flex items-center gap-2">
                  {formatLiters(r.liters)} لتر · {money(r.amount)}
                  <StatusBadge tone={saleStatusTone(r.status)}>{saleStatusLabel(r.status)}</StatusBadge>
                </span>
              </li>
            ))}
          </ul>
          {load.hasMore && (
            <Button variant="secondary" className="mt-2" disabled={loadingMore} onClick={showMore}>
              {loadingMore ? "جارٍ التحميل…" : "تحميل المزيد"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
