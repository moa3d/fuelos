"use client";
// «كل محطاتي» (docs/superpowers/specs/2026-12-25-all-stations-design.md). One RPC across every station
// the caller runs. This route is deliberately unguarded (sectionForPath returns null for it) and ignores
// the sidebar's current station and that station's section gates entirely — a locked "sales" section on
// the currently-selected station must never affect this page.
import {
  currencyLabel, formatLiters, formatMoney, formatTime, latestResult, FEATURE_DISABLED_MESSAGE,
} from "@fuelos/core";
import { AlertBanner, Button, StatusBadge, cx, type BadgeTone } from "@fuelos/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { loadStationsOverview, type Period } from "@/lib/stations-overview-data";
import {
  approvalsNote, hasMultipleStations, sortStations, stationClickTarget, stationLabel, stationStatusBadge, stationsOverviewTotals,
  type StationOverviewRow,
} from "@/lib/stations-overview-rules";
import { useOffice } from "../office-context";

type Load =
  | { status: "loading" }
  | { status: "error" }
  | { status: "empty" }
  | { status: "ready"; rows: StationOverviewRow[]; fetchedAt: string };

const PERIODS: [Period, string][] = [["today", "اليوم"], ["yesterday", "أمس"], ["week", "آخر 7 أيام"], ["month", "هذا الشهر"]];

export default function StationsOverviewPage() {
  const router = useRouter();
  const { memberships, switchStation } = useOffice();
  const redirect = !hasMultipleStations(memberships.length);

  const [period, setPeriod] = useState<Period>("today");
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState<{ id: number; value: Load }>();
  const requestIdRef = useRef(0);
  const lastLoadRef = useRef<{ at: number; period: Period } | null>(null);

  useEffect(() => {
    if (redirect) router.replace("/dashboard");
  }, [redirect, router]);

  function fetchNow() {
    const id = ++requestIdRef.current;
    loadStationsOverview(period).then(
      (rows) => {
        lastLoadRef.current = { at: Date.now(), period };
        setShown((prev) => latestResult(prev, { id, value: rows.length === 0 ? { status: "empty" } : { status: "ready", rows, fetchedAt: new Date().toISOString() } }));
      },
      () => setShown((prev) => latestResult(prev, { id, value: { status: "error" } })),
    );
    return id;
  }

  useEffect(() => {
    if (redirect) return;
    const id = fetchNow();
    // Effects must not call setState synchronously (react-hooks/set-state-in-effect) — deferred to a
    // microtask, matching every other load effect on this app's dashboard pages.
    void Promise.resolve().then(() => {
      setShown((prev) => latestResult(prev, { id, value: { status: "loading" } }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchNow closes over `period` itself
  }, [period, tick, redirect]);

  // refresh on focus — same 30 s skip rule as the dashboard
  useEffect(() => {
    if (redirect) return;
    const onFocus = () => {
      const last = lastLoadRef.current;
      if (last && last.period === period && Date.now() - last.at < 30_000) return;
      setTick((t) => t + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [period, redirect]);

  function switchPeriod(p: Period) {
    if (p === period) return;
    setShown((prev) => (prev ? { id: prev.id, value: { status: "loading" } } : prev));
    setPeriod(p);
  }

  function retry() {
    setShown((prev) => (prev ? { id: prev.id, value: { status: "loading" } } : prev));
    setTick((t) => t + 1);
  }

  function openStation(stationId: string) {
    const target = stationClickTarget(stationId);
    switchStation(target.switchTo);
    router.push(target.navigateTo);
  }

  if (redirect) return null;

  const load: Load = shown?.value ?? { status: "loading" };

  return (
    <div className="mx-auto flex max-w-[1152px] flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-display-32">كل محطاتي</h1>
          {load.status === "ready" && (
            <p className="text-body-regular-14 text-text-secondary">آخر تحديث {formatTime(load.fetchedAt)} · من الخادم</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="الفترة" className="flex rounded-md border border-border-default bg-surface-card p-1">
            {PERIODS.map(([p, label]) => (
              <button key={p} type="button" role="tab" aria-selected={period === p} onClick={() => switchPeriod(p)}
                className={cx("h-9 rounded-sm px-4 text-body-strong-14", period === p ? "bg-brand-primary text-white" : "text-text-secondary")}>
                {label}
              </button>
            ))}
          </div>
          <Button variant="secondary" onClick={retry}>تحديث</Button>
        </div>
      </header>

      {load.status === "loading" && (
        <div aria-busy className="flex flex-col gap-3">
          <span className="h-24 animate-pulse rounded-lg bg-surface-muted" />
          {[0, 1, 2].map((i) => <span key={i} className="h-20 animate-pulse rounded-lg bg-surface-muted" />)}
        </div>
      )}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل المحطات" action={<Button variant="secondary" onClick={retry}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      )}
      {load.status === "empty" && <p className="text-body-regular-14 text-text-secondary">لا توجد محطات.</p>}
      {load.status === "ready" && (
        <>
          <Totals rows={load.rows} />
          <ul className="flex flex-col gap-3">
            {sortStations(load.rows).map((r) => <StationCard key={r.stationId} row={r} onOpen={() => openStation(r.stationId)} />)}
          </ul>
        </>
      )}
    </div>
  );
}

function Totals({ rows }: { rows: StationOverviewRow[] }) {
  const totals = stationsOverviewTotals(rows);
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface-card p-5 shadow-card">
      {totals.map((t) => (
        <div key={t.currencyCode} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-baseline gap-4">
            <span className="text-number-xl-32">{formatMoney(t.amount, currencyLabel(t.currencyCode))}</span>
            <span className="text-body-regular-14 text-text-secondary">{formatLiters(t.liters)} لتر</span>
          </div>
          {t.excludedStationNames.length > 0 && (
            <p className="text-body-small-12 text-text-secondary">
              المجموع لا يشمل محطة {t.excludedStationNames.join("، محطة ")}.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function StationCard({ row, onOpen }: { row: StationOverviewRow; onOpen: () => void }) {
  const badge = row.status !== "active" ? stationStatusBadge(row.status) : null;
  const alerts: string[] = [];
  if (row.lowTanks !== null && row.lowTanks > 0) alerts.push("خزان منخفض");
  if (row.pendingApprovals !== null && row.pendingApprovals > 0) alerts.push(approvalsNote(row.pendingApprovals));

  return (
    <li>
      <button type="button" onClick={onOpen}
        className="flex w-full flex-col gap-2 rounded-lg bg-surface-card p-4 text-start shadow-card outline-none focus-visible:ring-2 focus-visible:ring-brand-primary-50 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body-strong-14">{stationLabel(row)}</span>
            {badge && <StatusBadge tone={badge.tone as BadgeTone}>{badge.label}</StatusBadge>}
            {row.openShifts !== null && row.openShifts > 0 && <StatusBadge tone="info">{row.openShifts} مناوبة مفتوحة</StatusBadge>}
          </div>
          {alerts.length > 0 && <p className="mt-1 text-body-small-12 text-status-warning-700">{alerts.join(" · ")}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-body-regular-14">
          {row.soldLiters === null || row.soldAmount === null ? (
            <span className="text-body-small-12 text-text-secondary">{FEATURE_DISABLED_MESSAGE}</span>
          ) : (
            <>
              <span>{formatLiters(row.soldLiters)} لتر</span>
              <span className="text-body-strong-14">{formatMoney(row.soldAmount, currencyLabel(row.currencyCode))}</span>
            </>
          )}
        </div>
      </button>
    </li>
  );
}
