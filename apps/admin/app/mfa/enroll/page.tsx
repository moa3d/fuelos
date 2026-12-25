"use client";
// Mandatory two-step verification for platform staff (docs/superpowers/specs/2026-12-25-two-step-verification-design.md):
// "No verified factor → the linking screen, before any admin page. It cannot be skipped." Reached from
// (app)/layout.tsx whenever the signed-in admin has zero verified factors — there is deliberately no
// way to cancel out of this screen back into the app.
import { authErrorMessage, isFriendlyNameTaken, shouldSubmitCode } from "@fuelos/core";
import { AlertBanner, Button, CodeInput, Input } from "@fuelos/ui";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { mfaFactors, mfaStartEnrollment, mfaVerifyEnrollment } from "@/lib/mfa-data";
import { supabase } from "@/lib/supabase";
import type { MfaFactorSummary } from "@fuelos/core";

type Step =
  | { step: "loading" }
  | { step: "error" }
  | { step: "name"; factors: MfaFactorSummary[] }
  | { step: "qr"; factorId: string; qrCode: string; secret: string }
  | { step: "done" };

export default function MfaEnrollPage() {
  const router = useRouter();
  const [state, setState] = useState<Step>({ step: "loading" });
  const [name, setName] = useState("هاتفي الأساسي");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lastSubmitted = useRef<string | null>(null);

  useEffect(() => {
    mfaFactors().then(
      (res) => setState(res.ok ? { step: "name", factors: res.factors } : { step: "error" }),
      () => setState({ step: "error" }),
    );
  }, []);

  const nameTaken = state.step === "name" && name.trim() !== "" && isFriendlyNameTaken(state.factors, name);

  async function startEnroll() {
    if (state.step !== "name" || !name.trim() || nameTaken || busy) return;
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

  async function signOut() {
    await supabase().auth.signOut({ scope: "local" });
    router.replace("/login");
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section className="w-full max-w-[460px] rounded-xl border border-border-default bg-surface-card p-8 shadow-raised">
        <h1 className="text-display-32">تفعيل التحقق بخطوتين</h1>
        <p className="mt-1 text-body-regular-14 text-text-secondary">حسابات فريق المنصة تصل إلى كل محطة — هذا الإجراء إلزامي ولا يمكن تخطّيه.</p>

        {state.step === "loading" && <span aria-busy className="mt-6 block h-40 animate-pulse rounded-md bg-surface-muted" />}

        {state.step === "error" && (
          <AlertBanner tone="danger" className="mt-6" title="تعذّر تحميل الصفحة" action={<Button variant="secondary" onClick={() => router.refresh()}>إعادة المحاولة</Button>} />
        )}

        {state.step === "name" && (
          <div className="mt-6 flex flex-col gap-4">
            <p className="text-body-small-12 text-text-secondary">أضف تطبيق مصادقة (مثل Google Authenticator) — تفعيله يسجّل خروج جلساتك الأخرى فوراً.</p>
            <Input label="اسم الهاتف" placeholder="هاتفي الأساسي" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
              error={nameTaken ? "هذا الاسم مستخدم لهاتف آخر — اختر اسماً مختلفاً" : undefined} />
            {error && <AlertBanner tone="danger" title={error} />}
            <Button variant="action" size="lg" block disabled={!name.trim() || nameTaken || busy} onClick={startEnroll}>
              {busy ? "جارٍ التحضير…" : "متابعة"}
            </Button>
          </div>
        )}

        {state.step === "qr" && (
          <div className="mt-6 flex flex-col gap-4">
            <p className="text-body-small-12 text-text-secondary">امسح الرمز بتطبيق المصادقة، أو أدخل المفتاح يدوياً، ثم اكتب الرمز الظاهر فيه.</p>
            {/* @supabase/supabase-js's enroll() already returns qrCode as a full "data:image/svg+xml;utf-8,<svg…>"
                URI (GoTrueClient.js) — wrapping it again here would double-encode it into a broken image.
                Never logged, stored, or sent anywhere else. A plain <img> is deliberate: next/image would
                route this one-time secret-bearing data URI through Next's own image optimizer/cache. */}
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
          <div className="mt-6 flex flex-col gap-4">
            <AlertBanner tone="success" title="تم التفعيل">سُجّل خروج جلساتك الأخرى.</AlertBanner>
            <Button variant="action" size="lg" block onClick={() => router.replace("/dashboard")}>متابعة إلى اللوحة</Button>
          </div>
        )}

        <button type="button" onClick={signOut} className="mt-6 text-body-regular-14 text-text-secondary underline">تسجيل الخروج</button>
      </section>
    </main>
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
