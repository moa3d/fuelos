"use client";
// Segment-level error boundary for private (signed-in) customer pages: catches rendering and data-loading
// errors and reports them to Sentry. The bottom nav stays intact.
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function PrivateError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => { Sentry.captureException(error); }, [error]);

  return (
    <div className="mx-auto flex max-w-[480px] flex-col items-center justify-center gap-4 py-16 p-4 text-center">
      <p className="text-heading-h2-20 text-status-danger-700">حدث خطأ</p>
      <p className="text-body-regular-14 text-text-secondary">تعذّر تحميل هذه الصفحة — حاول مرة أخرى</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-lg bg-brand-primary px-5 py-2 text-body-strong-14 text-text-on-dark"
      >
        إعادة المحاولة
      </button>
    </div>
  );
}
