"use client";
// «ما اسمك؟» — mandatory name step for nameless signed-in customers, and the edit screen from «حسابي».
// Lives outside (private) so it has no bottom bar and cannot loop: /name never redirects to /name.
import { Button, Input, AlertBanner } from "@fuelos/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import * as Sentry from "@sentry/nextjs";
import { resetAnalytics, track } from "@/lib/analytics-client";
import { customerAccess } from "@/lib/customer-access";
import { nameError, needsName, normalizeName, safeNext } from "@/lib/name-rules";
import { supabase } from "@/lib/supabase";

export default function NamePage() {
  return (
    <Suspense
      fallback={
        <div aria-busy className="mx-auto max-w-[420px] p-6">
          <span className="block h-40 animate-pulse rounded-lg bg-surface-muted" />
        </div>
      }
    >
      <NameForm />
    </Suspense>
  );
}

type AccessState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; userId: string; existingName: string | null };

function NameForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));

  const [accessState, setAccessState] = useState<AccessState>({ status: "loading" });
  const [value, setValue] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    customerAccess().then(
      (a) => {
        if (a.kind === "signed-out") { router.replace("/login"); return; }
        if (a.kind === "error") { setAccessState({ status: "error" }); return; }
        setAccessState({ status: "ready", userId: a.userId, existingName: a.name });
        setValue(a.name ?? "");
      },
      () => setAccessState({ status: "error" }),
    );
  }, [router]);

  if (accessState.status === "loading") {
    return (
      <div aria-busy className="mx-auto max-w-[420px] p-6">
        <span className="block h-40 animate-pulse rounded-lg bg-surface-muted" />
      </div>
    );
  }
  if (accessState.status === "error") {
    return (
      <p className="mx-auto max-w-[420px] p-6 text-center text-body-regular-14 text-text-secondary">
        تعذّر التحقق من حسابك — أعد فتح الصفحة.
      </p>
    );
  }

  const { userId, existingName } = accessState;
  const mandatory = needsName(existingName);
  const title = mandatory ? "ما اسمك؟" : "تعديل الاسم";
  const submitLabel = mandatory ? "متابعة" : "حفظ";
  const error = submitted ? nameError(value) : null;

  const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (nameError(value)) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSaveError(null);
    try {
      const { error: dbErr } = await supabase()
        .from("customers")
        .upsert({ id: userId, full_name: normalizeName(value) });
      if (dbErr) {
        setSaveError("تعذّر حفظ الاسم، حاول مرة أخرى");
        return;
      }
      track("name_saved", { mode: mandatory ? "first" : "edit" });
      router.replace(next);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function handleSignOut() {
    resetAnalytics();
    Sentry.setUser(null);
    await supabase().auth.signOut();
    router.replace("/");
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-[420px] flex-col p-6">
      {/* Back link (edit mode only) */}
      {!mandatory && (
        <Link
          href={next}
          className={`-ms-2 mb-4 inline-flex min-h-11 items-center gap-1 self-start text-body-strong-14 text-brand-primary ${FOCUS}`}
        >
          <Icon name="chevron-left" size={18} className="rtl:rotate-180" />
          رجوع
        </Link>
      )}

      <div className="flex flex-1 flex-col gap-6">
        <div>
          <h1 className="text-heading-h1-24 text-text-primary">{title}</h1>
          <p className="mt-1 text-body-small-12 text-text-secondary">يظهر اسمك للمحطة عند التعبئة</p>
        </div>

        {saveError && <AlertBanner tone="danger" title={saveError} />}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <div className="ph-no-capture">
            <Input
              label="الاسم"
              autoComplete="name"
              maxLength={60}
              value={value}
              onChange={(e) => { setValue(e.target.value); setSaveError(null); }}
              error={error ?? undefined}
            />
          </div>
          <Button type="submit" variant="action" size="lg" block disabled={busy}>
            {busy ? "جارٍ الحفظ…" : submitLabel}
          </Button>
        </form>

        {/* Sign-out link — only on the mandatory screen */}
        {mandatory && (
          <button
            type="button"
            onClick={handleSignOut}
            className={`mt-auto self-center text-body-regular-14 text-text-secondary underline underline-offset-2 ${FOCUS}`}
          >
            تسجيل الخروج
          </button>
        )}
      </div>
    </div>
  );
}
