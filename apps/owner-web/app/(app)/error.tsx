"use client";
// Segment-level error boundary for the (app) route group: catches rendering and data-loading errors inside
// any office page and reports them to Sentry. The layout (sidebar / shell) stays intact.
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function OfficeError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => { Sentry.captureException(error); }, [error]);

  return (
    <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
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
