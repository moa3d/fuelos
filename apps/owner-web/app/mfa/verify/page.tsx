"use client";
// Shared two-step verification code screen (docs/superpowers/specs/2026-12-25-two-step-verification-design.md).
// Reached after any sign-in, or at app start with a saved aal1 session that already has a verified
// factor — nothing else loads before this. `?next=` is where to go once verified (default /dashboard).
import { authErrorMessage, needsStepUp, safeRedirectPath, shouldSubmitCode } from "@fuelos/core";
import { AlertBanner, Button, CodeInput } from "@fuelos/ui";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { mfaAssuranceLevel, mfaVerifyStepUp } from "@/lib/mfa-data";
import { supabase } from "@/lib/supabase";

type State = { status: "checking" } | { status: "needed" } | { status: "not_needed" } | { status: "error" };

export default function MfaVerifyPage() {
  return (
    <Suspense fallback={<main className="flex min-h-dvh items-center justify-center p-4"><span aria-busy className="block h-64 w-full max-w-[420px] animate-pulse rounded-xl bg-surface-muted" /></main>}>
      <MfaVerifyForm />
    </Suspense>
  );
}

function MfaVerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeRedirectPath(params.get("next"), "/dashboard");
  const [state, setState] = useState<State>({ status: "checking" });
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [showHelp, setShowHelp] = useState(false);
  const lastSubmitted = useRef<string | null>(null);

  useEffect(() => {
    mfaAssuranceLevel().then(
      (res) => setState(!res.ok ? { status: "error" } : needsStepUp(res.currentLevel, res.nextLevel) ? { status: "needed" } : { status: "not_needed" }),
      () => setState({ status: "error" }),
    );
  }, []);

  useEffect(() => {
    if (state.status === "not_needed") router.replace(next);
  }, [state.status, next, router]);

  async function submit(submittedCode: string) {
    if (busy || !shouldSubmitCode(submittedCode, lastSubmitted.current)) return;
    lastSubmitted.current = submittedCode;
    setBusy(true);
    setError(undefined);
    const res = await mfaVerifyStepUp(submittedCode).catch(() => ({ ok: false as const, code: undefined }));
    setBusy(false);
    if (res.ok) return router.replace(next);
    setError(authErrorMessage({ code: res.code }));
  }

  async function signOut() {
    await supabase().auth.signOut({ scope: "local" });
    router.replace("/login");
  }

  if (state.status === "checking" || state.status === "not_needed") {
    return <main className="flex min-h-dvh items-center justify-center p-4"><span aria-busy className="block h-64 w-full max-w-[420px] animate-pulse rounded-xl bg-surface-muted" /></main>;
  }
  if (state.status === "error") {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <AlertBanner tone="danger" title="تعذّر التحقق من حسابك" action={<Button variant="secondary" onClick={() => router.refresh()}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section className="w-full max-w-[420px] rounded-xl border border-border-default bg-surface-card p-8 shadow-raised">
        <h1 className="text-display-32">التحقق بخطوتين</h1>
        <p className="mt-1 text-body-regular-14 text-text-secondary">اكتب الرمز الظاهر الآن في تطبيق المصادقة على هاتفك</p>
        {error && <AlertBanner tone="danger" className="mt-4" title={error} />}
        <div className="mt-6 flex flex-col gap-4">
          <CodeInput label="الرمز" value={code} disabled={busy}
            onChange={(v) => { setCode(v); setError(undefined); }}
            onComplete={(v) => void submit(v)} />
          <Button variant="primary" size="lg" block disabled={code.length < 6 || busy} onClick={() => void submit(code)}>
            {busy ? "جارٍ التحقق…" : "تحقق"}
          </Button>
          <div className="flex items-center justify-between text-body-regular-14">
            <button type="button" onClick={signOut} className="text-text-secondary">تسجيل الخروج</button>
            <button type="button" onClick={() => setShowHelp((s) => !s)} className="text-brand-primary">لا أستطيع الوصول إلى هاتفي</button>
          </div>
          {showHelp && (
            <AlertBanner tone="info" title="تواصل مع فريق FuelOS">
              راسل الدعم الفني من صفحة «الدعم» بعد تسجيل الدخول من جهاز آخر، أو اطلب من صاحب المحطة ذلك — سنتحقق من هويتك قبل إلغاء رمزك الحالي.
            </AlertBanner>
          )}
        </div>
      </section>
    </main>
  );
}
