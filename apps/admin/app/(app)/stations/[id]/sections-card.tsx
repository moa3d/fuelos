"use client";
// Sections card for a station: per-section feature switches + multi-station flag.
// «الأقسام» — platform-staff-only writes; read-only for non-admins.
import { AlertBanner, Button } from "@fuelos/ui";
import {
  applyToggle, canEnable, currencyLabel, dependentsOn,
  SECTION_LABEL, STATION_SECTIONS, type StationSection,
} from "@fuelos/core";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { describeChange } from "@/lib/sections-rules";
import {
  loadStationSections, saveMultiStation, saveStationSections,
  type StationSectionsData,
} from "@/lib/sections-data";
import { isPlatformAdmin } from "@/lib/subscriptions-data";

type CardState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: StationSectionsData; isAdmin: boolean };

type SaveState = "idle" | "saving" | "saved" | { refused: string };

export function SectionsCard({ stationId }: { stationId: string }) {
  const [card, setCard] = useState<CardState>({ status: "loading" });
  const [tick, setTick] = useState(0);

  // Pending (staged but not yet saved) sections
  const [pending, setPending] = useState<StationSection[]>([]);

  // multi-station save state (immediate — not staged)
  const [multiSave, setMultiSave] = useState<SaveState>("idle");

  // sections save state
  const [saveState, setSaveState] = useState<SaveState>("idle");

  // dialog state
  type Dialog =
    | { kind: "sales-off"; dependents: StationSection[] }
    | { kind: "save"; turnedOn: StationSection[]; turnedOff: StationSection[] };
  const [dialog, setDialog] = useState<Dialog | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([loadStationSections(stationId), isPlatformAdmin()]).then(
      ([data, isAdmin]) => {
        if (!alive) return;
        setCard({ status: "ready", data, isAdmin });
        setPending(data.sections);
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

  // ---- toggle a section in pending state ----
  function handleToggle(key: StationSection, on: boolean) {
    if (card.status !== "ready" || !card.isAdmin) return;
    // Turning sales off when dependents are on: show confirmation
    if (!on && key === "sales") {
      const deps = dependentsOn(pending);
      if (deps.length > 0) {
        setDialog({ kind: "sales-off", dependents: deps });
        return;
      }
    }
    setPending((p) => applyToggle(p, key, on));
    setSaveState("idle");
  }

  function confirmSalesOff() {
    setPending((p) => applyToggle(p, "sales", false));
    setSaveState("idle");
    setDialog(null);
  }

  // ---- «تطبيق أقسام الباقة» ----
  function applySuggested() {
    if (card.status !== "ready") return;
    setPending(card.data.suggested);
    setSaveState("idle");
  }

  // ---- save (stages the confirmation dialog) ----
  function handleSaveClick() {
    if (card.status !== "ready" || !card.isAdmin) return;
    const { turnedOn, turnedOff } = describeChange(card.data.sections, pending);
    setDialog({ kind: "save", turnedOn, turnedOff });
  }

  async function confirmSave() {
    if (card.status !== "ready") return;
    setDialog(null);
    setSaveState("saving");
    const res = await saveStationSections(stationId, pending).catch(() => ({
      ok: false as const,
      message: "لا يوجد اتصال بالخادم",
    }));
    if (res.ok) {
      setSaveState("saved");
      setCard((c) => c.status === "ready" ? { ...c, data: { ...c.data, sections: pending } } : c);
    } else {
      setSaveState({ refused: res.message });
    }
  }

  // ---- multi-station switch ----
  async function handleMultiStation(enabled: boolean) {
    if (card.status !== "ready" || !card.isAdmin) return;
    setMultiSave("saving");
    const res = await saveMultiStation(stationId, enabled).catch(() => ({
      ok: false as const,
      message: "لا يوجد اتصال بالخادم",
    }));
    if (res.ok) {
      setMultiSave("saved");
      setCard((c) => c.status === "ready" ? { ...c, data: { ...c.data, multiStation: enabled } } : c);
    } else {
      setMultiSave({ refused: res.message });
    }
  }

  // ---- render ----
  if (card.status === "loading") {
    return <span className="block h-64 animate-pulse rounded-lg bg-surface-muted" />;
  }

  if (card.status === "error") {
    return (
      <AlertBanner tone="danger" title="تعذّر تحميل الأقسام"
        action={<Button variant="secondary" onClick={refresh}>إعادة المحاولة</Button>} />
    );
  }

  const { data, isAdmin } = card;

  return (
    <>
      <section className="flex flex-col gap-4 rounded-lg bg-surface-card p-6 shadow-card">
        {/* header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-heading-h2-20">الأقسام</h2>
            {data.plan && (
              <p className="text-body-regular-14 text-text-secondary">
                {data.plan.name} · {data.plan.price} {currencyLabel(data.plan.currency)}
              </p>
            )}
          </div>
          {isAdmin && (
            <Button variant="secondary" size="md" disabled={saveState === "saving"} onClick={applySuggested}>
              تطبيق أقسام الباقة
            </Button>
          )}
        </div>

        {/* read-only note */}
        {!isAdmin && (
          <AlertBanner tone="info" title="للاطلاع فقط — تعديل الأقسام متاح لمدير المنصة" />
        )}

        {/* refused / saved banners */}
        {typeof saveState === "object" && "refused" in saveState && (
          <AlertBanner tone="danger" title={saveState.refused} />
        )}
        {saveState === "saved" && (
          <AlertBanner tone="success" title="حُفظت الأقسام بنجاح" />
        )}

        {/* 8 section switches */}
        <div className="flex flex-col divide-y divide-border-default">
          {STATION_SECTIONS.map((key) => {
            const enabled = pending.includes(key);
            const blocked = !canEnable(pending, key);
            return (
              <SwitchRow
                key={key}
                label={SECTION_LABEL[key]}
                checked={enabled}
                disabled={!isAdmin || saveState === "saving" || (blocked && !enabled)}
                hint={blocked && !enabled ? "يتطلب تفعيل المبيعات" : undefined}
                onChange={(on) => handleToggle(key, on)}
              />
            );
          })}
        </div>

        {/* multi-station switch */}
        <div className="border-t border-border-default pt-4">
          {typeof multiSave === "object" && "refused" in multiSave && (
            <AlertBanner tone="danger" title={multiSave.refused} className="mb-3" />
          )}
          {multiSave === "saved" && (
            <AlertBanner tone="success" title="حُفظ إعداد عدة محطات" className="mb-3" />
          )}
          <SwitchRow
            label={SECTION_LABEL["multi_station"]}
            checked={data.multiStation}
            disabled={!isAdmin || multiSave === "saving"}
            onChange={(on) => handleMultiStation(on)}
          />
        </div>

        {/* save button */}
        {isAdmin && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="md"
              disabled={saveState === "saving"}
              onClick={handleSaveClick}
            >
              {saveState === "saving" ? "جارٍ الحفظ…" : "حفظ الأقسام"}
            </Button>
          </div>
        )}
      </section>

      {/* dialogs */}
      {dialog && dialog.kind === "sales-off" && createPortal(
        <ConfirmDialog
          title="تعطيل المبيعات"
          message={
            `تعطيل المبيعات سيعطّل أيضاً: ${dialog.dependents.map((k) => SECTION_LABEL[k]).join("، ")}. تعطيل القسم لا يحذف البيانات.`
          }
          confirmLabel="تعطيل"
          onConfirm={confirmSalesOff}
          onCancel={() => setDialog(null)}
        />,
        document.body,
      )}

      {dialog && dialog.kind === "save" && createPortal(
        <ConfirmDialog
          title="تأكيد حفظ الأقسام"
          message={buildSaveMessage(dialog.turnedOn, dialog.turnedOff)}
          confirmLabel="حفظ"
          onConfirm={confirmSave}
          onCancel={() => setDialog(null)}
        />,
        document.body,
      )}
    </>
  );
}

function buildSaveMessage(turnedOn: StationSection[], turnedOff: StationSection[]): string {
  const parts: string[] = [];
  if (turnedOn.length > 0) parts.push(`تفعيل: ${turnedOn.map((k) => SECTION_LABEL[k]).join("، ")}`);
  if (turnedOff.length > 0) parts.push(`تعطيل: ${turnedOff.map((k) => SECTION_LABEL[k]).join("، ")}`);
  if (parts.length === 0) parts.push("لا تغييرات في الأقسام");
  parts.push("تعطيل القسم لا يحذف البيانات.");
  return parts.join(" — ");
}

function SwitchRow({ label, checked, disabled, hint, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  hint?: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div>
        <span className="text-body-regular-14">{label}</span>
        {hint && <p className="text-body-small-12 text-text-secondary">{hint}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        dir="ltr"
        onClick={() => !disabled && onChange(!checked)}
        className={
          "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors " +
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary " +
          "disabled:cursor-not-allowed disabled:opacity-50 " +
          (checked ? "bg-brand-primary" : "bg-surface-muted")
        }
      >
        <span
          aria-hidden
          className={
            "pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform " +
            (checked ? "translate-x-5" : "translate-x-0")
          }
        />
      </button>
    </div>
  );
}

function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-md rounded-lg bg-surface-card p-6 shadow-raised">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-heading-h2-20">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="إغلاق"
            className="flex size-8 items-center justify-center rounded-md text-text-secondary hover:bg-surface-muted"
          >
            ✕
          </button>
        </div>
        <p className="mb-6 text-body-regular-14">{message}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" size="md" onClick={onCancel}>إلغاء</Button>
          <Button variant="primary" size="md" onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
