"use client";
// «حالة المحطة» (spec §2) — the one-tap open/closed + crowd card at the top of the open-shift screen.
// Status writes are online-only: setStationStatus() calls the RPC directly, never the offline outbox
// (fuelos-offline-sync — a crowd reading that reaches customers an hour late is worse than none).
import { crowdBadge, openBadge, type CrowdLevel, type StationStatusView } from "@fuelos/core";
import { AlertBanner, Button, StatusBadge } from "@fuelos/ui";
import { useEffect, useRef, useState } from "react";
import { loadStationStatus, setStationStatus, StationStatusLoadError, type StatusOutcome, type StatusPatch } from "@/lib/station-status";
import { timeAgo } from "@/lib/time-ago";
import { useOnline } from "@/lib/use-online";
import { useRecoveringRetry } from "@/lib/use-recovering-retry";

const OFFLINE_MESSAGE = "تحديث الحالة يحتاج اتصالاً";
const RPC_FALLBACK_MESSAGE = "تعذّر تحديث الحالة — تحقق من الاتصال";
const LOAD_ERROR_MESSAGE = "تعذّر تحميل حالة المحطة";
const CROWD_LEVELS: CrowdLevel[] = ["none", "medium", "high"];

export function StationStatusCard({ stationId }: { stationId: string }) {
  const online = useOnline();
  const [view, setView] = useState<StationStatusView>();
  const [loadError, setLoadError] = useState<{ temporary: boolean }>();
  // Separate from loadError's *visible* state on purpose: this only drives the recovering-retry hook's
  // single-flight guard, and must never itself change what's rendered (no flicker during a background
  // retry — the same banner stays up throughout, same as before this hook existed).
  const [loading, setLoading] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  // A manual "إعادة المحاولة" tap can overlap a background retry already in flight (up to 15 s to time
  // out) — whichever finishes last would otherwise win, possibly putting the banner back over a form
  // the attendant is using. requestIdRef makes only the most recently started call apply its result.
  const requestIdRef = useRef(0);

  async function load() {
    const id = ++requestIdRef.current;
    setLoading(true);
    try {
      const v = await loadStationStatus(stationId);
      if (requestIdRef.current !== id) return; // superseded by a newer call — discard this result
      setView(v);
      setLoadError(undefined);
    } catch (e) {
      if (requestIdRef.current !== id) return;
      setLoadError({ temporary: e instanceof StationStatusLoadError ? e.temporary : false });
    } finally {
      if (requestIdRef.current === id) setLoading(false);
    }
  }

  // Effects must not call setState synchronously (react-hooks/set-state-in-effect) — load() does, as
  // its very first statement, so the call is deferred to a microtask the same way the file's other
  // effects already chain a .then()/.catch() rather than calling an async setter function directly.
  useEffect(() => {
    void Promise.resolve().then(load);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load() closes over stationId itself; re-running on every load() identity change would defeat the backoff below
  }, [stationId]);

  useRecoveringRetry(
    { active: loadError !== undefined, temporary: loadError?.temporary ?? false, loading },
    () => void load(),
  );

  async function apply(patch: StatusPatch) {
    if (busy.current || !online || !view) return;
    busy.current = true;
    setSaving(true);
    setSaveError(undefined);
    const previous = view;
    const now = new Date().toISOString();
    setView({
      ...previous,
      ...(patch.open !== undefined ? { isOpen: patch.open, openSource: "manual" as const, openSetAt: now } : {}),
      ...(patch.crowd !== undefined ? { crowd: patch.crowd, crowdSetAt: now, crowdStale: false } : {}),
    });
    const res: StatusOutcome = await setStationStatus(stationId, patch).catch(() => ({ ok: false, message: RPC_FALLBACK_MESSAGE }));
    if (res.ok) setView(res.view);
    else {
      setView(previous);
      setSaveError(res.message);
    }
    setSaving(false);
    busy.current = false;
  }

  if (loadError) {
    if (!online) {
      return <AlertBanner tone="warning" title={OFFLINE_MESSAGE} />;
    }
    return (
      <AlertBanner tone="danger" title={LOAD_ERROR_MESSAGE}
        action={<Button variant="secondary" onClick={() => void load()}>إعادة المحاولة</Button>}>
        حاول مرة أخرى، وإن تكرر الخطأ فاتصل بالمدير.
      </AlertBanner>
    );
  }

  if (!view) {
    return <section aria-busy className="h-32 animate-pulse rounded-lg bg-surface-muted" />;
  }

  const disabled = !online || saving;

  return (
    <section className="flex flex-col gap-3 rounded-lg bg-surface-card p-4 shadow-card">
      <h2 className="text-body-strong-14 text-text-secondary">حالة المحطة</h2>

      <Button
        type="button"
        aria-pressed={view.isOpen === true}
        variant={view.isOpen === true ? "action" : "secondary"}
        block
        disabled={disabled}
        className="min-h-12"
        onClick={() => void apply({ open: view.isOpen !== true })}
      >
        {`المحطة ${openBadge(view.isOpen).label}`}
      </Button>
      {view.isOpen === true && view.openSource === "shift" && (
        <p className="text-label-11 text-text-muted">مفتوحة — مناوبة جارية</p>
      )}

      <div role="radiogroup" aria-label="الزحام" className="grid grid-cols-3 gap-2">
        {CROWD_LEVELS.map((level) => {
          const badge = crowdBadge(level);
          const active = view.crowd === level;
          return (
            <Button
              key={level}
              type="button"
              role="radio"
              aria-checked={active}
              variant={active ? "primary" : "secondary"}
              block
              disabled={disabled}
              className="min-h-11"
              onClick={() => void apply({ crowd: level })}
            >
              <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
            </Button>
          );
        })}
      </div>

      {!online ? (
        <p className="text-body-small-12 text-status-warning-700">{OFFLINE_MESSAGE}</p>
      ) : view.crowdStale ? (
        <p className="text-body-small-12 text-status-warning-700">حدّث الزحام ليراه الزبائن</p>
      ) : (
        <p className="text-body-small-12 text-text-secondary">آخر تحديث {timeAgo(view.crowdSetAt!)}</p>
      )}

      {saveError && <p role="alert" className="text-body-small-12 text-status-danger-700">{saveError}</p>}
    </section>
  );
}
