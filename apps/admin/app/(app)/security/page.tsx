"use client";
// «الأمان»: platform staff's own linked phones (docs/superpowers/specs/2026-12-25-two-step-verification-design.md).
// Mandatory for every admin account — there is no "turn off" here, unlike the owner app's Settings.
import { authErrorMessage, canRemoveFactor, isFriendlyNameTaken, shouldSubmitCode } from "@fuelos/core";
import { AlertBanner, Button, CodeInput, Input } from "@fuelos/ui";
import { useEffect, useRef, useState } from "react";
import { mfaFactors, mfaStartEnrollment, mfaVerifyEnrollment, mfaRemoveFactor } from "@/lib/mfa-data";
import type { MfaFactorSummary } from "@fuelos/core";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; factors: MfaFactorSummary[] };

export default function SecurityPage() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const [enrolling, setEnrolling] = useState(false);

  useEffect(() => {
    let alive = true;
    mfaFactors().then(
      (res) => { if (alive) setLoad(res.ok ? { status: "ready", factors: res.factors } : { status: "error" }); },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [tick]);

  function refresh() { setLoad({ status: "loading" }); setTick((t) => t + 1); }

  const factors = load.status === "ready" ? load.factors : [];
  const verified = factors.filter((f) => f.status === "verified");

  return (
    <div className="mx-auto flex max-w-[640px] flex-col gap-6">
      <h1 className="text-display-32">الأمان</h1>

      <section className="flex flex-col gap-4 rounded-lg bg-surface-card p-6 shadow-card">
        <h2 className="text-heading-h2-20">الهواتف المسجّلة</h2>

        {load.status === "loading" && <span className="block h-32 animate-pulse rounded-lg bg-surface-muted" />}
        {load.status === "error" && (
          <AlertBanner tone="danger" title="تعذّر تحميل الهواتف المسجّلة" action={<Button variant="secondary" onClick={refresh}>إعادة المحاولة</Button>} />
        )}

        {load.status === "ready" && (
          <>
            <ul className="flex flex-col divide-y divide-border-default">
              {verified.map((f) => <FactorRow key={f.id} factor={f} factors={factors} onChanged={refresh} />)}
            </ul>
            <Button variant="secondary" onClick={() => setEnrolling(true)}>+ إضافة هاتف احتياطي</Button>
          </>
        )}
      </section>

      {enrolling && (
        <EnrollModal existingFactors={factors} onClose={() => setEnrolling(false)} onDone={() => { setEnrolling(false); refresh(); }} />
      )}
    </div>
  );
}

function FactorRow({ factor, factors, onChanged }: { factor: MfaFactorSummary; factors: MfaFactorSummary[]; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const removable = canRemoveFactor(factors, factor.id);

  async function remove() {
    setBusy(true); setMsg(undefined);
    const res = await mfaRemoveFactor(factor.id).catch(() => ({ ok: false as const, code: undefined }));
    setBusy(false);
    if (!res.ok) return setMsg(authErrorMessage({ code: res.code }));
    onChanged();
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3 text-body-regular-14">
      <span>{factor.friendlyName || "هاتف بلا اسم"}</span>
      {!confirming ? (
        <Button variant="ghost" size="md" disabled={!removable} title={removable ? undefined : "لا يمكن إزالة آخر هاتف مسجّل"} onClick={() => setConfirming(true)}>
          إزالة
        </Button>
      ) : (
        <div className="flex items-center gap-2">
          {msg && <span className="text-body-small-12 text-status-danger-700">{msg}</span>}
          <Button variant="danger" size="md" disabled={busy} onClick={remove}>{busy ? "…" : "تأكيد الإزالة"}</Button>
          <Button variant="ghost" size="md" onClick={() => setConfirming(false)}>إلغاء</Button>
        </div>
      )}
    </li>
  );
}

type EnrollStep = { step: "name" } | { step: "qr"; factorId: string; qrCode: string; secret: string } | { step: "done" };

function EnrollModal({ existingFactors, onClose, onDone }: { existingFactors: MfaFactorSummary[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [state, setState] = useState<EnrollStep>({ step: "name" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lastSubmitted = useRef<string | null>(null);
  const nameTaken = name.trim() !== "" && isFriendlyNameTaken(existingFactors, name);

  async function startEnroll() {
    if (!name.trim() || nameTaken || busy) return;
    setBusy(true); setError(undefined);
    const res = await mfaStartEnrollment(name.trim()).catch(() => ({ ok: false as const, code: undefined }));
    setBusy(false);
    if (!res.ok) return setError(authErrorMessage({ code: res.code }));
    setState({ step: "qr", factorId: res.factorId, qrCode: res.qrCode, secret: res.secret });
  }

  async function verify(submitted: string) {
    if (state.step !== "qr" || busy || !shouldSubmitCode(submitted, lastSubmitted.current)) return;
    lastSubmitted.current = submitted;
    setBusy(true); setError(undefined);
    const res = await mfaVerifyEnrollment(state.factorId, submitted).catch(() => ({ ok: false as const, code: undefined }));
    setBusy(false);
    if (!res.ok) return setError(authErrorMessage({ code: res.code }));
    setState({ step: "done" });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="إضافة هاتف">
      <div className="w-full max-w-md rounded-lg bg-surface-card p-6 shadow-raised">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-heading-h2-20">إضافة هاتف</h2>
          {state.step !== "qr" && (
            <button type="button" onClick={onClose} aria-label="إغلاق" className="flex size-8 items-center justify-center rounded-md text-text-secondary hover:bg-surface-muted">✕</button>
          )}
        </div>

        {state.step === "name" && (
          <div className="flex flex-col gap-4">
            <p className="text-body-small-12 text-text-secondary">تفعيل هذا الهاتف يسجّل خروج جلساتك الأخرى فوراً.</p>
            <Input label="اسم الهاتف" placeholder="هاتف احتياطي" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
              error={nameTaken ? "هذا الاسم مستخدم لهاتف آخر — اختر اسماً مختلفاً" : undefined} />
            {error && <AlertBanner tone="danger" title={error} />}
            <div className="flex gap-2">
              <Button variant="action" size="lg" block disabled={!name.trim() || nameTaken || busy} onClick={startEnroll}>
                {busy ? "جارٍ التحضير…" : "متابعة"}
              </Button>
              <Button variant="ghost" onClick={onClose}>إلغاء</Button>
            </div>
          </div>
        )}

        {state.step === "qr" && (
          <div className="flex flex-col gap-4">
            <p className="text-body-small-12 text-text-secondary">امسح الرمز بتطبيق المصادقة، أو أدخل المفتاح يدوياً، ثم اكتب الرمز الظاهر فيه.</p>
            {/* @supabase/supabase-js's enroll() already returns qrCode as a full "data:image/svg+xml;utf-8,<svg…>"
                URI (GoTrueClient.js) — wrapping it again here would double-encode it into a broken image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={state.qrCode} alt="QR" className="mx-auto h-40 w-40" />
            <SecretField secret={state.secret} />
            {error && <AlertBanner tone="danger" title={error} />}
            <CodeInput label="الرمز" value={code} disabled={busy} onChange={(v) => { setCode(v); setError(undefined); }} onComplete={(v) => void verify(v)} />
            <Button variant="action" size="lg" block disabled={code.length < 6 || busy} onClick={() => void verify(code)}>
              {busy ? "جارٍ التحقق…" : "تحقق وتفعيل"}
            </Button>
          </div>
        )}

        {state.step === "done" && (
          <div className="flex flex-col gap-4">
            <AlertBanner tone="success" title="تم التفعيل">سُجّل خروج جلساتك الأخرى.</AlertBanner>
            <Button variant="action" onClick={onDone}>تم</Button>
          </div>
        )}
      </div>
    </div>
  );
}

function SecretField({ secret }: { secret: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-label-11 text-text-secondary">المفتاح (إن تعذّر مسح الرمز)</p>
      <div className="flex items-center gap-2">
        <p dir="ltr" className="flex-1 break-all rounded-md bg-surface-muted p-2 font-mono text-body-small-12">{secret}</p>
        <Button variant="secondary" size="md" onClick={() => { navigator.clipboard?.writeText(secret); setCopied(true); }}>
          {copied ? "تم ✓" : "نسخ"}
        </Button>
      </div>
    </div>
  );
}
