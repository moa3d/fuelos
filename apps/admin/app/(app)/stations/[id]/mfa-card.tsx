"use client";
// Station page: owners/accountants' two-step status + reset (docs/superpowers/specs/2026-12-25-two-step-verification-design.md).
// Platform admin only — require_role/is_platform_admin is enforced by admin_station_mfa()/reset-member-mfa
// server-side; this card just shows and asks for a reason, never assumes it's allowed.
import { AlertBanner, Button, StatusBadge, TextArea } from "@fuelos/ui";
import { useEffect, useState } from "react";
import { loadStationMfa, resetMemberMfa, type StationMfaRow } from "@/lib/mfa-data";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; rows: StationMfaRow[] };

export function MfaCard({ stationId }: { stationId: string }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const [resetting, setResetting] = useState<StationMfaRow>();

  useEffect(() => {
    let alive = true;
    loadStationMfa(stationId).then(
      (rows) => { if (alive) setLoad({ status: "ready", rows }); },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [stationId, tick]);

  function refresh() { setLoad({ status: "loading" }); setTick((t) => t + 1); }

  return (
    <section className="rounded-lg bg-surface-card p-6 shadow-card">
      <h2 className="text-heading-h2-20">التحقق بخطوتين</h2>
      <p className="mt-1 text-body-regular-14 text-text-secondary">صاحب المحطة والمحاسب — التفعيل اختياري من جهتهم.</p>

      {load.status === "loading" && <span className="mt-4 block h-24 animate-pulse rounded-lg bg-surface-muted" />}
      {load.status === "error" && (
        <AlertBanner tone="danger" className="mt-4" title="تعذّر تحميل حالة التحقق بخطوتين" action={<Button variant="secondary" onClick={refresh}>إعادة المحاولة</Button>} />
      )}

      {load.status === "ready" && (
        load.rows.length === 0 ? (
          <p className="mt-4 text-body-regular-14 text-text-secondary">لا يوجد صاحب محطة أو محاسب نشط بعد.</p>
        ) : (
          <ul className="mt-4 flex flex-col divide-y divide-border-default">
            {load.rows.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-body-regular-14">
                <div>
                  <p>{r.displayName}</p>
                  <p className="text-body-small-12 text-text-secondary">{r.role === "owner" ? "صاحب المحطة" : "محاسب"}</p>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge tone={r.mfaEnabled ? "success" : "neutral"}>{r.mfaEnabled ? "مفعّل" : "غير مفعّل"}</StatusBadge>
                  {r.mfaEnabled && (
                    <Button variant="ghost" size="md" onClick={() => setResetting(r)}>إعادة ضبط التحقق بخطوتين</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      {resetting && (
        <ResetMfaModal stationId={stationId} member={resetting} onClose={() => setResetting(undefined)} onDone={() => { setResetting(undefined); refresh(); }} />
      )}
    </section>
  );
}

function ResetMfaModal({ stationId, member, onClose, onDone }: {
  stationId: string; member: StationMfaRow; onClose: () => void; onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function confirm() {
    if (!reason.trim() || !confirmed || busy) return;
    setBusy(true); setError(undefined);
    const res = await resetMemberMfa(stationId, member.userId, reason.trim()).catch(() => ({ ok: false as const, message: "لا يوجد اتصال بالخادم" }));
    setBusy(false);
    if (!res.ok) return setError(res.message);
    onDone();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="إعادة ضبط التحقق بخطوتين">
      <div className="w-full max-w-md rounded-lg bg-surface-card p-6 shadow-raised">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-heading-h2-20">إعادة ضبط التحقق بخطوتين</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="flex size-8 items-center justify-center rounded-md text-text-secondary hover:bg-surface-muted">✕</button>
        </div>
        <div className="flex flex-col gap-4">
          <AlertBanner tone="warning" title={`إزالة كل هواتف ${member.displayName} المسجّلة`}>
            تحقّق من هوية الشخص أولاً — اتصل برقمه المسجّل لديك قبل المتابعة. هذا الإجراء يُسجَّل في سجل التدقيق.
          </AlertBanner>
          <TextArea label="السبب" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: فقد هاتفه، تحقّقت من هويته هاتفياً" />
          <label className="flex items-center gap-2 text-body-regular-14">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="size-4 accent-[var(--color-brand-primary)]" />
            تحقّقت من هوية الشخص قبل المتابعة
          </label>
          {error && <AlertBanner tone="danger" title={error} />}
          <div className="flex gap-2">
            <Button variant="danger" size="lg" block disabled={!reason.trim() || !confirmed || busy} onClick={confirm}>
              {busy ? "جارٍ إعادة الضبط…" : "تأكيد إعادة الضبط"}
            </Button>
            <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
