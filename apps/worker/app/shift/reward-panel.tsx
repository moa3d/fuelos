"use client";
// «مكافآت متاحة» — shows the linked customer's redeemable rewards under the customer card on S2.
// Redemption requires network; it never blocks or delays recording a sale.
import { formatNumber } from "@fuelos/core";
import { AlertBanner, Button } from "@fuelos/ui";
import { useState } from "react";
import { createPortal } from "react-dom";
import { type CustomerMatch, lookupCustomerForSale } from "@/lib/customer-lookup";
import { redeemReward } from "@/lib/reward-redeem";
import {
  applyRedeem,
  confirmText,
  requestFor,
  successText,
  type PendingRequest,
  type RedeemableReward,
} from "@/lib/reward-rules";

type PanelBanner = { tone: "success" | "warning"; message: string };

export function RewardPanel({
  stationId,
  online,
  customer,
  onChange,
}: {
  stationId: string;
  online: boolean;
  customer: CustomerMatch;
  onChange: (c: CustomerMatch) => void;
}) {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [sheet, setSheet] = useState<RedeemableReward | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [panelBanner, setPanelBanner] = useState<PanelBanner | null>(null);

  if (customer.rewards.length === 0) return null;

  function openSheet(reward: RedeemableReward) {
    const req = requestFor(pending, reward.tierId, () => crypto.randomUUID());
    setPending(req);
    setSheet(reward);
    setSheetError(null);
    setPanelBanner(null);
  }

  function closeSheet() {
    setSheet(null);
    setSaving(false);
    // Keep pending so the same request id is reused on retry
  }

  async function confirm() {
    if (!sheet || !pending || saving) return;
    setSaving(true);
    setSheetError(null);
    const res = await redeemReward(stationId, customer.customerId, pending.tierId, pending.id);
    setSaving(false);
    if (res.ok) {
      setSheet(null);
      setPending(null);
      setPanelBanner({ tone: "success", message: successText(res.result) });
      onChange(applyRedeem(customer, res.result));
    } else if (res.code === "FUELOS_INSUFFICIENT_POINTS") {
      setSheet(null);
      setPending(null);
      setPanelBanner({ tone: "warning", message: res.message });
      // Refresh the customer so the attendant sees the actual current balance
      lookupCustomerForSale(stationId, customer.query)
        .then((freshRes) => { if (freshRes.ok && freshRes.match) onChange(freshRes.match); })
        .catch(() => null);
    } else {
      // Keep sheet open for retry with the same request id (idempotent RPC)
      setSheetError(res.message);
    }
  }

  return (
    <>
      <div className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface-card p-4">
        <h3 className="text-body-strong-14 text-text-secondary">مكافآت متاحة</h3>
        {panelBanner && <AlertBanner tone={panelBanner.tone} title={panelBanner.message} />}
        {!online && (
          <p className="text-body-small-12 text-status-warning-700" role="status">
            الصرف يحتاج اتصالاً
          </p>
        )}
        <ul className="flex flex-col divide-y divide-border-default">
          {customer.rewards.map((reward) => (
            <li key={reward.tierId} className="flex items-center justify-between gap-3 py-2">
              <div className="flex-1">
                <p className="text-body-regular-14">{reward.title}</p>
                <p className="text-body-small-12 text-text-secondary">
                  {formatNumber(reward.pointsRequired, 0)} نقطة
                </p>
              </div>
              <Button variant="secondary" size="md" disabled={!online} onClick={() => openSheet(reward)}>
                صرف
              </Button>
            </li>
          ))}
        </ul>
      </div>

      {sheet && createPortal(
        <div
          role="dialog"
          aria-modal
          aria-label="تأكيد الصرف"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
        >
          <div className="w-full max-w-md rounded-xl bg-surface-primary p-6 shadow-xl">
            <h3 className="text-heading-h3-16">تأكيد الصرف</h3>
            <p className="mt-2 text-body-regular-14 text-text-secondary">
              {confirmText(sheet, customer.displayName)}
            </p>
            {sheetError && (
              <div className="mt-4">
                <AlertBanner tone="danger" title={sheetError} />
              </div>
            )}
            <div className="mt-6 flex gap-3">
              <Button variant="secondary" disabled={saving} onClick={closeSheet}>إلغاء</Button>
              <Button variant="action" disabled={saving} onClick={() => void confirm()}>
                {saving ? "جارٍ الصرف…" : "تأكيد"}
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
