"use client";
// T1 — دليل المحطات (design/screens/T1.png). Guest-accessible: public_stations() is granted to anon, same
// pattern as the old public_station_prices view it replaces (see docs/briefs for the station-live-status
// plan). Shows every active station's live open/crowd status, prices and availability, with fuel/open/
// available filters and an optional "nearest first" sort once the visitor shares their location.
import { formatMoney, openBadge, retryRead } from "@fuelos/core";
import { AlertBanner, Button, StatusBadge, cx } from "@fuelos/ui";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { identifyCustomer, track } from "@/lib/analytics-client";
import { needsName } from "@/lib/name-rules";
import { AdBanner } from "@/components/AdBanner";
import { BottomNav } from "@/components/BottomNav";
import { FuelChips } from "@/components/FuelChips";
import { Icon } from "@/components/Icon";
import { StationTile, type TileRow } from "@/components/StationTile";
import { customerAccess, type CustomerAccess } from "@/lib/customer-access";
import { currencyLabel } from "@/lib/prices-rules";
import { distanceKm, formatDistance } from "@/lib/distance";
import { filterStations, fuelNames, sortStations, type DirectoryStation } from "@/lib/stations-rules";
import { loadStations, type StationsData } from "@/lib/stations-data";
import { fuelColor, shortFuelLabel, tileMetaLine, tilePriceState } from "@/lib/tile-rules";
import { useHere } from "@/lib/use-here";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; data: StationsData };

const ALL_FUEL = "الكل";

export default function HomePage() {
  const router = useRouter();
  const [access, setAccess] = useState<CustomerAccess>();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [tick, setTick] = useState(0);
  const [fuel, setFuel] = useState(ALL_FUEL);
  const [openOnly, setOpenOnly] = useState(false);
  const [availableOnly, setAvailableOnly] = useState(false);
  const { here, state: hereState, ask: askHere } = useHere();

  useEffect(() => {
    customerAccess().then(
      (a) => {
        if (a.kind === "customer" && needsName(a.name)) { router.replace("/name"); return; }
        if (a.kind === "customer") identifyCustomer(a.userId);
        setAccess(a);
      },
      () => setAccess({ kind: "error" }),
    );
  }, [tick, router]);

  useEffect(() => {
    let alive = true;
    retryRead(() => loadStations(), { retries: 1, delayMs: 2000 }).then(
      (data) => { if (alive) setLoad({ status: "ready", data }); },
      () => { if (alive) setLoad({ status: "error" }); },
    );
    return () => { alive = false; };
  }, [tick]);

  function refresh() {
    setLoad({ status: "loading" });
    setTick((t) => t + 1);
  }

  const stations = load.status === "ready" ? load.data.stations : [];
  const products = fuelNames(stations);
  const filtered = filterStations(stations, { fuel: fuel === ALL_FUEL ? null : fuel, openOnly, availableOnly });
  const shown = sortStations(filtered, hereState === "ok" ? here : null);
  const signedIn = access?.kind === "customer";
  const city = stations[0]?.city ?? null;
  const filtersActive = fuel !== ALL_FUEL || openOnly || availableOnly;

  return (
    <div className="mx-auto flex max-w-[480px] flex-col gap-6 p-4 pb-32">
      <header>
        <h1 className="text-heading-h1-24 text-text-primary">{signedIn ? `مرحباً${access.name ? "، " + access.name : ""}` : "أسعار المحطات"}</h1>
        <p className="text-body-small-12 text-text-secondary">{signedIn ? "تصفّح المحطات القريبة وأسعارها" : "تصفّح دون حساب، أو سجّل الدخول لمزيد"}</p>
      </header>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 text-body-regular-14 text-text-secondary">{city}</div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/map" className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-body-strong-14 text-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">
            <Icon name="pin" size={16} />
            الخريطة
          </Link>
          <Button variant="secondary" className="min-h-11" onClick={() => { track("nearest_clicked"); askHere(); }} disabled={hereState === "asking"} aria-busy={hereState === "asking"}>
            <Icon name="pin" size={16} />
            الأقرب إليّ
          </Button>
        </div>
      </div>

      <AdBanner />

      <div className="flex flex-col gap-2">
        <FuelChips items={[ALL_FUEL, ...products]} value={fuel} onChange={(f) => { setFuel(f); track("fuel_filter_changed", { fuel: f }); }} label="الوقود" />
        <div role="group" aria-label="فلاتر إضافية" className="flex flex-wrap gap-2">
          <ToggleChip label="مفتوحة الآن" pressed={openOnly} onToggle={() => setOpenOnly((v) => !v)} />
          <ToggleChip label="المتوفر فقط" pressed={availableOnly} onToggle={() => setAvailableOnly((v) => !v)} />
        </div>
      </div>

      {hereState === "denied" && (
        <AlertBanner tone="info" title="فعّل الموقع لترتيب المحطات حسب قربها منك" />
      )}

      {load.status === "loading" && <Skeleton />}
      {load.status === "error" && (
        <AlertBanner tone="danger" title="تعذّر تحميل المحطات" action={<RetryButton onClick={refresh} />}>
          تحقق من الاتصال بالإنترنت ثم حاول مرة أخرى.
        </AlertBanner>
      )}
      {load.status === "ready" && shown.length === 0 && (
        <p className="rounded-[18px] border border-border-default bg-surface-card p-6 text-center text-body-regular-14 text-text-secondary shadow-card">
          {filtersActive ? "لا محطات تطابق الفلاتر — جرّب إزالة أحدها" : "لا توجد محطات نشطة حالياً."}
        </p>
      )}

      {load.status === "ready" && shown.length > 0 && (
        <>
          <div className="flex items-baseline justify-between">
            <h2 className="text-heading-h3-16 text-text-primary">المحطات</h2>
            <span className="text-body-small-12 text-text-secondary">
              الأسعار بـ {currencyLabel("SYP")} لكل لتر
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {shown.map((s) => {
              const dist = hereState === "ok" && here !== null && s.lat !== null && s.lng !== null
                ? formatDistance(distanceKm(here, { lat: s.lat, lng: s.lng }))
                : undefined;
              return (
                <StationTile key={s.stationId} {...stationTileProps(s, dist)} />
              );
            })}
          </div>
        </>
      )}

      <BottomNav signedIn={signedIn} />
    </div>
  );
}

function stationTileProps(s: DirectoryStation, distance: string | undefined) {
  const open = openBadge(s.isOpen);
  const rows: TileRow[] = s.products.map((p) => ({
    id: p.productId,
    label: shortFuelLabel(p.name),
    color: fuelColor(p.name),
    state: tilePriceState({ price: p.price, availability: p.availability }),
    price: p.price !== null ? formatMoney(p.price, "") : null,
  }));
  return {
    name: s.name,
    href: `/station/${s.stationId}`,
    open: <StatusBadge tone={open.tone}>{open.label}</StatusBadge>,
    closed: s.isOpen === false,
    meta: tileMetaLine(distance, s.crowd),
    offer: s.offer !== null,
    rows,
  };
}

function ToggleChip({ label, pressed, onToggle }: { label: string; pressed: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cx(
        "relative h-[34px] rounded-full border px-4 text-body-strong-14 transition-colors motion-reduce:transition-none",
        "before:absolute before:inset-x-0 before:-inset-y-[5px] before:content-['']",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary",
        pressed
          ? "border-brand-primary bg-brand-primary text-text-on-dark"
          : "border-border-default bg-surface-card text-text-secondary",
      )}
    >
      {label}
    </button>
  );
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className={cx("inline-flex min-h-11 items-center justify-center rounded-md border border-border-strong bg-surface-card px-4 text-body-strong-14 text-text-primary transition-colors hover:bg-surface-muted motion-reduce:transition-none", "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary")}>
      إعادة المحاولة
    </button>
  );
}

function Skeleton() {
  return (
    <div aria-busy className="grid grid-cols-2 gap-3">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex min-h-[180px] flex-col gap-2 rounded-[20px] border border-border-default bg-surface-card p-3 shadow-card">
          <span className="h-4 w-14 motion-safe:animate-pulse rounded-full bg-surface-muted" />
          <span className="h-4 w-20 motion-safe:animate-pulse rounded-full bg-surface-muted" />
          <span className="mt-auto h-24 motion-safe:animate-pulse rounded-md bg-surface-muted" />
        </div>
      ))}
    </div>
  );
}
