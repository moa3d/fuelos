"use client";
import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { resetAnalytics } from "@/lib/analytics-client";
import { avatarInitial, displayName } from "@/lib/account-rules";
import { supabase } from "@/lib/supabase";
import { useCustomer } from "../customer-context";

export default function AccountPage() {
  const { name } = useCustomer();
  const [email, setEmail] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    supabase()
      .auth.getSession()
      .then(({ data: { session } }) => setEmail(session?.user.email ?? null));
  }, []);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    resetAnalytics();
    Sentry.setUser(null);
    await supabase().auth.signOut();
    // Private layout's onAuthStateChange redirects to /login automatically.
  }

  const initial = avatarInitial(name, email);
  const label = displayName(name);

  const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary";

  return (
    <div className="mx-auto flex max-w-[480px] flex-col gap-4 p-4 pb-10">
      <h1 className="text-heading-h1-24 text-text-primary">حسابي</h1>

      {/* Profile card — taps to edit name */}
      <Link
        href="/name?next=/account"
        className={`ph-no-capture flex min-h-[72px] items-center gap-4 rounded-[18px] border border-border-default bg-surface-card px-4 py-5 shadow-card transition-colors hover:bg-surface-muted motion-reduce:transition-none ${FOCUS}`}
      >
        <span
          aria-hidden="true"
          className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full bg-brand-primary text-heading-h2-20 font-bold text-white"
        >
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-heading-h3-16 text-text-primary">{label}</p>
          {email && (
            <p className="truncate text-body-small-12 text-text-secondary" dir="ltr">
              {email}
            </p>
          )}
        </div>
        <span className="shrink-0 text-body-small-12 text-brand-primary">تعديل</span>
      </Link>

      {/* Nav cards */}
      <nav className="flex flex-col divide-y divide-border-default overflow-hidden rounded-[18px] border border-border-default bg-surface-card shadow-card">
        <Link
          href="/vehicles"
          className={`flex min-h-[52px] items-center gap-3 px-4 text-body-regular-14 text-text-primary transition-colors hover:bg-surface-muted motion-reduce:transition-none ${FOCUS}`}
        >
          <Icon name="car" size={20} className="shrink-0 text-text-secondary" />
          <span className="flex-1">سياراتي</span>
          <Icon name="chevron-left" size={18} className="shrink-0 text-text-secondary rtl:rotate-180" />
        </Link>
        <Link
          href="/complaints"
          className={`flex min-h-[52px] items-center gap-3 px-4 text-body-regular-14 text-text-primary transition-colors hover:bg-surface-muted motion-reduce:transition-none ${FOCUS}`}
        >
          <Icon name="message" size={20} className="shrink-0 text-text-secondary" />
          <span className="flex-1">الشكاوى</span>
          <Icon name="chevron-left" size={18} className="shrink-0 text-text-secondary rtl:rotate-180" />
        </Link>
      </nav>

      {/* Logout row */}
      <button
        type="button"
        onClick={handleLogout}
        disabled={loggingOut}
        className={`flex min-h-[52px] w-full items-center gap-3 rounded-[18px] border border-border-default bg-surface-card px-4 text-body-regular-14 text-status-danger shadow-card transition-colors hover:bg-status-danger-50 disabled:opacity-60 motion-reduce:transition-none ${FOCUS}`}
      >
        <Icon name="logout" size={20} className="shrink-0" />
        <span className="flex-1 text-start">{loggingOut ? "جاري تسجيل الخروج…" : "تسجيل الخروج"}</span>
      </button>
    </div>
  );
}
