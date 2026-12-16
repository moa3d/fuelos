"use client";
import { formatDay } from "@fuelos/core";
import { AlertBanner } from "@fuelos/ui";
import { useEffect, useState } from "react";
import { loadRedemptions, type RedemptionRow } from "@/lib/rewards-settings-data";

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; rows: RedemptionRow[] };

export function RedemptionsLog({ stationId }: { stationId: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  // Only call setState inside .then()/.catch(), never directly in the effect body
  // (react-hooks/set-state-in-effect). stationId is fixed for a given settings page mount.
  useEffect(() => {
    let alive = true;
    loadRedemptions(stationId).then(
      (rows) => { if (alive) setState({ status: "ready", rows }); },
      () => { if (alive) setState({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [stationId]);

  if (state.status === "error") return <AlertBanner tone="danger" title="تعذّر تحميل سجل الصرف" />;

  if (state.status === "loading") {
    return <span className="block h-32 animate-pulse rounded-lg bg-surface-muted" />;
  }

  if (state.rows.length === 0) {
    return <p className="text-body-regular-14 text-text-secondary">لا توجد عمليات صرف بعد.</p>;
  }

  return (
    <ul className="flex flex-col divide-y divide-border-default">
      {state.rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-body-regular-14">
          <span className="text-text-secondary">{formatDay(row.createdAt)}</span>
          <span className="font-medium">{row.customerName.split(" ")[0]}</span>
          <span>{row.tierTitle}</span>
          <span dir="ltr">{row.pointsSpent} نقطة</span>
          <span className="text-text-secondary">{row.redeemedByName ?? "—"}</span>
        </li>
      ))}
    </ul>
  );
}
