"use client";
// Everything behind the office login: checks the session and the office role, then draws the desktop shell
// (1440 wide design: 256px dark sidebar on the right, content with 32px padding).
import * as Sentry from "@sentry/nextjs";
import { AlertBanner, Button, cx } from "@fuelos/ui";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { mfaAssuranceLevel } from "@/lib/mfa-data";
import { officeAccess, ROLE_LABEL, type Membership, type OfficeAccess } from "@/lib/office";
import { supabase } from "@/lib/supabase";
import { needsStepUp, type SectionKey } from "@fuelos/core";
import { featureGate, sectionForPath, type FeatureState } from "@/lib/features-rules";
import { loadMyFeatures } from "@/lib/features-data";
import { hasMultipleStations } from "@/lib/stations-overview-rules";
import { LockedSection } from "@/components/LockedSection";
import { OfficeContext } from "./office-context";

const STATION_KEY = "fuelos-office-station";

/** O-screens in the order of the milestone; only the built ones are links. */
const NAV: { href: string; label: string; ready: boolean }[] = [
  { href: "/dashboard", label: "لوحة القيادة", ready: true },
  { href: "/sales", label: "المبيعات والمناوبات", ready: true },
  { href: "/approvals", label: "الموافقات", ready: true },
  { href: "/tanks", label: "الخزانات والمخزون", ready: true },
  { href: "/prices", label: "أسعار الوقود", ready: true },
  { href: "/ledger", label: "القيود المحاسبية", ready: true },
  { href: "/customers", label: "العملاء والديون", ready: true },
  { href: "/reports", label: "التقارير والتحليلات", ready: true },
  { href: "/expenses", label: "المصاريف والموردون", ready: true },
  { href: "/complaints", label: "الشكاوى والبلاغات", ready: true },
  { href: "/settings", label: "الإعدادات والمستخدمون", ready: true },
  { href: "/support", label: "الدعم", ready: true },
];

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; userId: string; memberships: Membership[]; stationId: string };

export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ status: "loading" });
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [featuresState, setFeaturesState] = useState<FeatureState>(null);
  const [featuresTick, setFeaturesTick] = useState(0);

  // turns the result of officeAccess() into the page state (runs in a promise callback, not in the effect body)
  const apply = useCallback(async (access: OfficeAccess) => {
    if (access.kind === "office") {
      let saved: string | null = null;
      try { saved = localStorage.getItem(STATION_KEY); } catch { /* storage blocked */ }
      const stationId = access.memberships.some((m) => m.stationId === saved) ? saved! : access.memberships[0].stationId;
      const role = access.memberships.find((m) => m.stationId === stationId)?.role ?? access.memberships[0].role;
      Sentry.setUser({ id: access.userId });
      Sentry.setTag("role", role);
      Sentry.setTag("station_id", stationId);
      setState({ status: "ready", userId: access.userId, memberships: access.memberships, stationId });
    } else if (access.kind === "error") {
      setState({ status: "error" });
    } else {
      if (access.kind !== "signed-out") await supabase().auth.signOut({ scope: "local" });
      router.replace("/login");
    }
  }, [router]);

  // The level check runs before the access check, on every app start with a saved session too — a
  // verified factor at aal1 must see the code screen, never officeAccess()'s "none" (it reads zero
  // rows at aal1 once a factor is verified; see the design spec's "Consequence" note). A failed level
  // check (network failure) must never be read as "no step-up needed" and fall through to the access
  // check — it fails CLOSED, as an error state with a retry, same as a failed access check.
  const checkAccess = useCallback((path: string) => {
    mfaAssuranceLevel().then(
      (level) => {
        if (!level.ok) return setState({ status: "error" });
        if (needsStepUp(level.currentLevel, level.nextLevel)) {
          router.replace(`/mfa/verify?next=${encodeURIComponent(path)}`);
          return;
        }
        officeAccess().then(apply, () => setState({ status: "error" }));
      },
      () => setState({ status: "error" }),
    );
  }, [apply, router]);

  useEffect(() => {
    // `pathname` is read once here (this effect's own deps never include it) so a direct link lands
    // back where the user was headed once verified.
    checkAccess(pathname);
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") router.replace("/login");
    });
    return () => data.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `pathname` is read once, at first mount, on purpose
  }, [checkAccess, router]);

  // Load feature switches whenever the station changes or on window focus.
  // State is keyed by stationId — featureGate() returns "loading" when the stationId in state does not
  // match the current station, so old state is never shown for a new station without an explicit null-clear.
  const readyStation = state.status === "ready" ? state.stationId : undefined;
  useEffect(() => {
    if (!readyStation) return;
    let alive = true;

    function fetch() {
      loadMyFeatures(readyStation!).then(
        (features) => { if (alive) setFeaturesState({ stationId: readyStation!, status: "ready", features }); },
        () => {
          if (alive) setFeaturesState((prev) =>
            prev !== null && prev.stationId === readyStation && prev.status === "ready" ? prev : { stationId: readyStation!, status: "error" }
          );
        },
      );
    }

    fetch();
    window.addEventListener("focus", fetch);
    return () => {
      alive = false;
      window.removeEventListener("focus", fetch);
    };
  }, [readyStation, featuresTick]);

  // the sidebar badge: requests waiting for a decision (refreshed when the page changes or the tab gets focus)
  useEffect(() => {
    if (!readyStation) return;
    const count = () => supabase().from("approval_requests").select("id", { count: "exact", head: true })
      .eq("station_id", readyStation).eq("status", "pending")
      .then(({ count: n, error }) => { if (!error) setPendingApprovals(n ?? 0); });
    void count();
    window.addEventListener("focus", count);
    return () => window.removeEventListener("focus", count);
  }, [readyStation, pathname]);

  function retry() {
    setState({ status: "loading" });
    checkAccess(pathname);
  }

  function retryFeatures() {
    setFeaturesTick((t) => t + 1);
  }

  if (state.status === "loading") {
    return (
      <div className="flex min-h-dvh" aria-busy>
        <aside className="w-64 shrink-0 bg-brand-dark" />
        <main className="flex-1 p-8"><span className="block h-10 w-72 animate-pulse rounded-md bg-surface-muted" /></main>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <main className="flex min-h-dvh items-center justify-center p-4">
        <AlertBanner tone="danger" title="تعذّر التحقق من حسابك" action={<Button variant="secondary" onClick={retry}>إعادة المحاولة</Button>}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      </main>
    );
  }

  const current = state.memberships.find((m) => m.stationId === state.stationId)!;

  // Compute the content area gate for the current route.
  const contentGate = featureGate(featuresState, state.stationId, sectionForPath(pathname));

  // «كل محطاتي» only when there's more than one station to look across; at the top of the nav.
  const nav = hasMultipleStations(state.memberships.length)
    ? [{ href: "/stations", label: "كل محطاتي", ready: true }, ...NAV]
    : NAV;

  const value = {
    userId: state.userId,
    memberships: state.memberships,
    current,
    switchStation: (stationId: string) => {
      try { localStorage.setItem(STATION_KEY, stationId); } catch { /* storage blocked */ }
      setState({ ...state, stationId });
    },
    signOut: async () => {
      Sentry.setUser(null);
      await supabase().auth.signOut({ scope: "local" });
      router.replace("/login");
    },
    hasSection: (key: SectionKey): boolean => {
      if (featuresState === null || featuresState.status !== "ready") return false;
      if (featuresState.stationId !== state.stationId) return false;
      return featuresState.features.has(key);
    },
    featuresGate: (section: SectionKey | SectionKey[] | null) => featureGate(featuresState, state.stationId, section),
  };

  return (
    <OfficeContext.Provider value={value}>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 flex h-dvh w-64 shrink-0 flex-col bg-brand-dark text-text-on-dark">
          <div className="flex items-center gap-2 px-6 py-6">
            <span className="flex size-9 items-center justify-center rounded-md bg-brand-action text-brand-on-action">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 22h12M4 9h10M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9.83a2 2 0 0 0-.59-1.42L18 5" /></svg>
            </span>
            <span className="text-heading-h3-16">FuelOS</span>
          </div>

          {state.memberships.length > 1 ? (
            <label className="mx-4 mb-4 flex flex-col gap-1 text-label-11 text-text-on-dark-muted">
              المحطة
              <select value={state.stationId} onChange={(e) => value.switchStation(e.target.value)}
                className="h-10 rounded-md bg-brand-dark-800 px-3 text-body-strong-14 text-text-on-dark">
                {state.memberships.map((m) => <option key={m.stationId} value={m.stationId}>{m.stationName}</option>)}
              </select>
            </label>
          ) : (
            <p className="mx-6 mb-4 text-body-strong-14 text-text-on-dark-muted">{current.stationName}</p>
          )}

          <nav aria-label="الأقسام" className="flex-1 overflow-y-auto px-3">
            <ul className="flex flex-col gap-1">
              {nav.map((item) => {
                const active = pathname.startsWith(item.href);
                const itemGate = featureGate(featuresState, state.stationId, sectionForPath(item.href));
                const isLocked = itemGate === "locked";
                return (
                  <li key={item.href}>
                    {item.ready ? (
                      <Link href={item.href} aria-current={active ? "page" : undefined}
                        className={cx("flex h-10 items-center rounded-md px-3 text-body-strong-14",
                          active ? "bg-brand-dark-700 text-text-on-dark" : "text-text-on-dark-muted hover:bg-brand-dark-800")}>
                        <span className="flex-1">{item.label}</span>
                        {isLocked && (
                          <>
                            <span className="sr-only">غير مفعّل</span>
                            <span className="ms-1 opacity-60" aria-hidden>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
                              </svg>
                            </span>
                          </>
                        )}
                        {!isLocked && item.href === "/approvals" && pendingApprovals > 0 && (
                          <span className="flex size-6 items-center justify-center rounded-full bg-status-warning text-label-11 text-brand-dark"
                            aria-label={`${pendingApprovals} طلبات بانتظار القرار`}>{pendingApprovals}</span>
                        )}
                      </Link>
                    ) : (
                      <span aria-disabled className="flex h-10 items-center justify-between rounded-md px-3 text-body-regular-14 text-text-on-dark-muted opacity-60">
                        {item.label}<span className="text-label-11">قريباً</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="border-t border-brand-dark-700 px-6 py-4">
            <p className="truncate text-body-strong-14">{current.displayName}</p>
            <p className="text-body-small-12 text-text-on-dark-muted">{ROLE_LABEL[current.role]}</p>
            <button type="button" onClick={value.signOut} className="mt-2 text-body-small-12 text-text-on-dark-muted underline">
              تسجيل الخروج
            </button>
          </div>
        </aside>
        <main className="min-w-0 flex-1 p-8">
          {contentGate === "locked" ? (
            <LockedSection />
          ) : contentGate === "loading" ? (
            <span className="block h-10 w-72 animate-pulse rounded-md bg-surface-muted" aria-busy />
          ) : contentGate === "error" ? (
            <AlertBanner tone="danger" title="تعذّر التحقق من أقسام محطتك"
              action={<Button variant="secondary" onClick={retryFeatures}>إعادة المحاولة</Button>}
            />
          ) : (
            children
          )}
        </main>
      </div>
    </OfficeContext.Provider>
  );
}
