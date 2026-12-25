// sale_status ('recorded' | 'pending_approval' | 'voided') → Arabic label + badge tone, shared by
// every screen that shows a sale's status: matches the labels already used on the owner customers
// page's transaction list. No imports, so `node --test` runs it directly.

const SALE_STATUS: Record<string, [string, "success" | "warning" | "danger"]> = {
  recorded: ["مسجّلة", "success"],
  pending_approval: ["بانتظار موافقة", "warning"],
  voided: ["ملغاة", "danger"],
};

export function saleStatusLabel(status: string): string {
  return SALE_STATUS[status]?.[0] ?? status;
}

export function saleStatusTone(status: string): "success" | "warning" | "danger" {
  return SALE_STATUS[status]?.[1] ?? "warning";
}
