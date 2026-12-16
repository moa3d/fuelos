"use client";
// C6 «مكافآتي والعروض» (design/screens/C6.png, CU9). Complaints (C7) moved to their own page (/complaints) now
// that the bottom nav gives every section its own tab; the old combined URL still works as a redirect for
// anyone with /rewards?tab=complaints bookmarked or shared.
// Points, their value and reward tiers are all per station (docs/briefs/06a) — one balance card per station
// with any points; offer codes show with a copy button when the owner set one. Personalized offer eligibility
// (offers.rule) still isn't built (docs/briefs/04g).
import { formatDay, formatMoney, formatNumber } from "@fuelos/core";
import { AlertBanner, StatusBadge, cx } from "@fuelos/ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { IconBox } from "@/components/IconBox";
import { ProgressBar } from "@/components/ProgressBar";
import { Icon } from "@/components/Icon";
import { endingSoon, sortOffers } from "@/lib/rewards-rules";
import { track } from "@/lib/analytics-client";
import { loadRewards, type RewardsData } from "@/lib/rewards-data";
import { useHere } from "@/lib/use-here";
import { distanceKm, formatDistance } from "@/lib/distance";
import { useCustomer } from "../customer-context";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary";

export default function RewardsPage() {
  const params = useSearchParams();
  const router = useRouter();
  const legacyComplaints = params.get("tab") === "complaints";

  useEffect(() => {
    if (legacyComplaints) router.replace("/complaints");
  }, [legacyComplaints, router]);

  if (legacyComplaints) return null;   // redirecting

  return (
    <div className="mx-auto flex max-w-[480px] flex-col gap-4 p-4 pb-10">
      <h1 className="text-heading-h1-24 text-text-primary">المكافآت والعروض</h1>
      <RewardsTab />
    </div>
  );
}

type RLoad = { status: "loading" } | { status: "error" } | { status: "ready"; data: RewardsData };
type Balance = RewardsData["balances"][number];

function RewardsTab() {
  const { userId } = useCustomer();
  const [load, setLoad] = useState<RLoad>({ status: "loading" });
  const [now] = useState(() => Date.now());
  const { here, state: hereState, ask } = useHere();

  useEffect(() => {
    track("rewards_opened");
    loadRewards(userId).then(
      (data) => setLoad({ status: "ready", data }),
      () => setLoad({ status: "error" }),
    );
  }, [userId]);

  // Reload on page refocus
  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === "visible") {
        loadRewards(userId).then(
          (data) => setLoad({ status: "ready", data }),
          () => {},
        );
      }
    };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, [userId]);

  if (load.status === "loading") {
    return (
      <div aria-busy className="flex flex-col gap-4">
        <span className="block h-44 motion-safe:animate-pulse rounded-lg bg-surface-muted" />
        <span className="block h-6 w-32 motion-safe:animate-pulse rounded-full bg-surface-muted" />
        <span className="block h-24 motion-safe:animate-pulse rounded-lg bg-surface-muted" />
        <span className="block h-24 motion-safe:animate-pulse rounded-lg bg-surface-muted" />
      </div>
    );
  }
  if (load.status === "error") return <AlertBanner tone="danger" title="تعذّر التحميل" />;
  const { data } = load;
  // Derive sorted offers — re-computed whenever `here` changes (useHere triggers a re-render)
  const displayedOffers = sortOffers(data.offers, here, now);
  const [primary, ...others] = data.balances;

  return (
    <>
      {/* 1. Points cards */}
      {primary ? (
        <PointsCard balance={primary} />
      ) : (
        <section className="flex items-start gap-3 rounded-lg border border-border-default bg-surface-card p-4 shadow-card">
          <IconBox icon="gift" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="text-body-strong-14 text-text-secondary">رصيد نقاطك</p>
            <p className="text-body-regular-14 text-text-primary">لا نقاط بعد — اربط أول فاتورة مؤكدة لتبدأ.</p>
          </div>
        </section>
      )}

      {others.length > 0 && (
        <ul className="flex flex-col gap-3">
          {others.map((b) => (
            <li key={b.stationId} className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-card p-3.5 shadow-card">
              <div className="flex items-center gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="truncate text-body-strong-14 text-text-primary">{b.stationName}</p>
                  {b.pointValue !== null && (
                    <p className="text-body-small-12 text-brand-action-700">≈ {formatMoney((b.pointsBalance * b.pointValue).toFixed(2), b.currency)}</p>
                  )}
                </div>
                <p className="shrink-0 text-number-m-18 text-text-primary">
                  {formatNumber(b.pointsBalance, 0)} <span className="text-body-small-12 text-text-secondary">نقطة</span>
                </p>
              </div>
              {b.rewards.length > 0 ? (
                <ul className="flex flex-col gap-1.5 border-t border-border-default pt-2">
                  {b.rewards.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-body-regular-14 text-text-primary">{r.title}</p>
                        <p className="text-body-small-12 text-text-secondary">{formatNumber(r.pointsRequired, 0)} نقطة</p>
                      </div>
                      {r.ready ? (
                        <StatusBadge tone="success">جاهزة للصرف</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">باقي {formatNumber(r.pointsLeft, 0)} نقطة</StatusBadge>
                      )}
                    </li>
                  ))}
                </ul>
              ) : b.nextTier ? (
                <p className="text-body-small-12 text-text-secondary border-t border-border-default pt-2">باقي {formatNumber(b.nextTier.pointsNeeded, 0)} نقطة لـ«{b.nextTier.title}»</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {/* 2. Station offers */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-heading-h3-16 text-text-primary">عروض المحطات</h2>
        <button
          type="button"
          onClick={ask}
          disabled={hereState === "asking"}
          className={cx(
            "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-label-12 transition-colors motion-reduce:transition-none",
            hereState === "ok"
              ? "border-brand-primary bg-brand-primary/10 text-brand-primary"
              : "border-border-default bg-surface-card text-text-secondary hover:border-brand-primary hover:text-brand-primary",
            hereState === "asking" && "opacity-60",
            FOCUS,
          )}
        >
          <Icon name="pin" size={14} />
          الأقرب إليّ
        </button>
      </div>

      {displayedOffers.length === 0 ? (
        <p className="rounded-[18px] border border-border-default bg-surface-card p-6 text-center text-body-regular-14 text-text-secondary shadow-card">لا توجد عروض حالياً.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {displayedOffers.map((o) => {
            const soon = endingSoon(o.endsAt, now);
            const dist = here && o.lat !== null && o.lng !== null
              ? formatDistance(distanceKm(here, { lat: o.lat, lng: o.lng }))
              : null;
            return (
              <li key={o.key} className="flex items-start gap-3 rounded-lg border border-border-default bg-surface-card p-3.5 shadow-card">
                <span className="shrink-0">
                  <IconBox icon="tag" tone="warning" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-body-strong-14 text-text-primary">{o.title}</p>
                  {o.description && (
                    <p className="text-body-regular-14 text-text-secondary">{o.description}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/station/${o.stationId}`} className={cx("text-body-small-12 text-brand-primary underline underline-offset-2", FOCUS)}>
                      {o.stationName}
                    </Link>
                    {o.endsAt && (
                      <span className="text-body-small-12 text-text-secondary">· ينتهي {formatDay(o.endsAt)}</span>
                    )}
                    {dist && (
                      <span className="text-body-small-12 text-text-secondary">· {dist}</span>
                    )}
                    {soon && <StatusBadge tone="warning">ينتهي قريباً</StatusBadge>}
                  </div>
                  {o.code && <CodeChip code={o.code} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* 3. Redemption history */}
      {data.redemptions.length > 0 && (
        <>
          <h2 className="text-heading-h3-16 text-text-primary">سجل الصرف</h2>
          <ul className="flex flex-col gap-3">
            {data.redemptions.map((r) => (
              <li key={r.id} className="flex flex-col gap-1 rounded-lg border border-border-default bg-surface-card p-3.5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-body-small-12 text-text-secondary">{formatDay(r.createdAt)} · {r.stationName}</p>
                  <p className="shrink-0 text-body-small-12 text-text-secondary">{formatNumber(r.pointsSpent, 0)} نقطة</p>
                </div>
                <p className="text-body-strong-14 text-text-primary">{r.title}</p>
                {r.couponCode && <CodeChip code={r.couponCode} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function PointsCard({ balance: b }: { balance: Balance }) {
  const pct = b.nextTier ? (b.pointsBalance / (b.pointsBalance + b.nextTier.pointsNeeded)) * 100 : 0;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface-card p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-body-strong-14 text-text-secondary">رصيد نقاطك · {b.stationName}</p>
        {b.pointValue !== null && (
          <p className="shrink-0 text-label-12 text-brand-action-700">≈ {formatMoney((b.pointsBalance * b.pointValue).toFixed(2), b.currency)}</p>
        )}
      </div>
      <p className="flex items-baseline gap-2">
        <span className="text-number-hero-44 text-brand-primary">{formatNumber(b.pointsBalance, 0)}</span>
        <span className="text-body-strong-14 text-text-secondary">نقطة</span>
      </p>
      {b.rewards.length > 0 ? (
        <ul className="flex flex-col gap-2 border-t border-border-default pt-2">
          {b.rewards.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-regular-14 text-text-primary">{r.title}</p>
                <p className="text-body-small-12 text-text-secondary">{formatNumber(r.pointsRequired, 0)} نقطة</p>
              </div>
              {r.ready ? (
                <StatusBadge tone="success">جاهزة للصرف</StatusBadge>
              ) : (
                <StatusBadge tone="neutral">باقي {formatNumber(r.pointsLeft, 0)} نقطة</StatusBadge>
              )}
            </li>
          ))}
        </ul>
      ) : (
        b.nextTier && (
          <>
            <ProgressBar value={pct} tone="action" label={`باقي ${formatNumber(b.nextTier.pointsNeeded, 0)} نقطة لـ«${b.nextTier.title}»`} />
            <p className="text-body-small-12 text-text-secondary">باقي {formatNumber(b.nextTier.pointsNeeded, 0)} نقطة لـ«{b.nextTier.title}»</p>
          </>
        )
      )}
    </section>
  );
}

function CodeChip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); }} dir="ltr"
      className={cx("mt-1 inline-flex min-h-11 items-center self-start rounded-[10px] text-body-small-12 text-brand-primary transition-colors motion-reduce:transition-none", FOCUS)}>
      <span className="inline-flex h-8 items-center gap-2 rounded-[10px] border border-dashed border-border-strong bg-surface-muted px-3">
        <span className="text-body-strong-14 text-text-primary">{code}</span>
        <Icon name="copy" size={14} className="text-text-secondary" />
        <span className="text-brand-primary">{copied ? "تم النسخ ✓" : "نسخ"}</span>
      </span>
    </button>
  );
}
