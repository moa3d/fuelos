"use client";
import { notFound } from "next/navigation";

export default function SentryTestPage() {
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production") notFound();
  return (
    <div className="mx-auto flex max-w-[480px] flex-col gap-4 p-6" dir="rtl">
      <h1 className="text-lg font-bold">اختبار Sentry — العميل</h1>
      <button
        type="button"
        className="rounded-lg bg-red-600 px-4 py-2 text-white"
        onClick={() => { throw new Error("FuelOS Sentry test (customer, client)"); }}
      >
        إرسال خطأ تجريبي (client)
      </button>
      <a
        href="/sentry-test/api"
        className="rounded-lg bg-orange-600 px-4 py-2 text-center text-white"
      >
        إرسال خطأ تجريبي (server)
      </a>
    </div>
  );
}
