"use client";
// «حالة المحطة» — shows lifecycle status (setup/active/suspended), a readiness checklist,
// and action buttons for platform admins (activate / suspend / reactivate).
import { AlertBanner, Button, StatusBadge } from "@fuelos/ui";
import { cx } from "@fuelos/ui";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { loadReadiness } from "@/lib/equipment-data";
import type { ReadinessData } from "@/lib/equipment-rules";
import { isPlatformAdmin } from "@/lib/subscriptions-data";
import { setAdminStationStatus } from "@/lib/station-status-data";
import {
  STATION_STATUS_LABEL, statusAction, statusReadinessItems,
  type StatusReadinessItem,
} from "@/lib/station-status-rules";
import type { StationStatus } from "@/lib/stations-rules";
import { stationBadge } from "@/lib/stations-rules";

type CardState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; readiness: ReadinessData; stationStatus: StationStatus; isAdmin: boolean };

type SaveState = "idle" | "saving" | "saved" | { refused: string };

export function StatusCard({ stationId }: { stationId: string }) {
  const [card, setCard] = useState<CardState>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [dialog, setDialog] = useState<{ label: string; next: StationStatus; confirmText: string } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([loadReadiness(stationId), isPlatformAdmin()]).then(
      ([readiness, isAdmin]) => {
        if (!alive) return;
        setCard({
          status: "ready",
          readiness,
          stationStatus: readiness.station_status as StationStatus,
          isAdmin,
        });
      },
      () => { if (alive) setCard({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [stationId, tick]);

  function refresh() {
    setCard({ status: "loading" });
    setSaveState("idle");
    setTick((t) => t + 1);
  }

  async function confirmAction() {
    if (!dialog || card.status !== "ready") return;
    setDialog(null);
    setSaveState("saving");
    const result = await setAdminStationStatus(stationId, dialog.next);
    if (result.ok) {
      setSaveState("saved");
      setTick((t) => t + 1);
    } else {
      setSaveState({ refused: result.message });
    }
  }

  if (card.status === "loading") {
    return (
      <section className="rounded-lg bg-surface-card p-6 shadow-card">
        <span className="block h-6 w-32 animate-pulse rounded bg-surface-muted" />
      </section>
    );
  }

  if (card.status === "error") {
    return (
      <section className="rounded-lg bg-surface-card p-6 shadow-card">
        <AlertBanner tone="danger" title="تعذّر تحميل حالة المحطة"
          action={<Button variant="secondary" onClick={refresh}>إعادة المحاولة</Button>}
        />
      </section>
    );
  }

  const { readiness, stationStatus, isAdmin } = card;
  const badge = stationBadge(stationStatus);
  const action = statusAction(stationStatus);
  const items: StatusReadinessItem[] = statusReadinessItems(readiness);
  const saving = saveState === "saving";

  return (
    <>
      <section className="rounded-lg bg-surface-card p-6 shadow-card">
        <div className="flex items-center justify-between">
          <h2 className="text-heading-h2-20">حالة المحطة</h2>
          <StatusBadge tone={badge.tone}>{STATION_STATUS_LABEL[stationStatus]}</StatusBadge>
        </div>

        {/* readiness checklist — informational only */}
        <ul className="mt-4 flex flex-col divide-y divide-border-default">
          {items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-2 py-2 text-body-regular-14">
              <span className={i.done ? undefined : "text-text-secondary"}>{i.label}</span>
              <span aria-hidden className={cx("text-body-strong-14", i.done ? "text-status-success-700" : "text-text-muted")}>
                {i.done ? "✓" : "—"}
              </span>
            </li>
          ))}
        </ul>

        {/* feedback */}
        {saveState === "saved" && (
          <div className="mt-4">
            <AlertBanner tone="success" title={`تم تحديث الحالة إلى «${STATION_STATUS_LABEL[stationStatus]}» بنجاح`} />
          </div>
        )}
        {typeof saveState === "object" && saveState.refused && (
          <div className="mt-4">
            <AlertBanner tone="danger" title="تعذّر تحديث الحالة">{saveState.refused}</AlertBanner>
          </div>
        )}

        {/* action */}
        <div className="mt-6">
          {isAdmin ? (
            <Button
              variant={action.variant}
              disabled={saving}
              onClick={() => setDialog({ label: action.label, next: action.next, confirmText: action.confirmText })}
            >
              {saving ? "جارٍ الحفظ…" : action.label}
            </Button>
          ) : (
            <p className="text-body-small-12 text-text-secondary">تغيير الحالة متاح لأدمن المنصة فقط.</p>
          )}
        </div>
      </section>

      {/* confirmation dialog */}
      {dialog && createPortal(
        <div role="dialog" aria-modal aria-label={dialog.label}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-surface-primary p-6 shadow-xl">
            <h3 className="text-heading-h3-16">{dialog.label}</h3>
            <p className="mt-2 text-body-regular-14 text-text-secondary">{dialog.confirmText}</p>
            <div className="mt-6 flex gap-3">
              <Button variant="secondary" onClick={() => setDialog(null)}>إلغاء</Button>
              <Button variant={action.variant} onClick={confirmAction}>تأكيد</Button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
