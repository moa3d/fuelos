// Pure helpers for station lifecycle status (setup / active / suspended). No runtime imports.
import type { StationStatus } from "./stations-rules.ts";
import type { ReadinessData } from "./equipment-rules.ts";

export const STATION_STATUS_LABEL: Record<StationStatus, string> = {
  setup: "قيد الإعداد",
  active: "مفعّلة",
  suspended: "موقوفة",
};

export type StatusAction = {
  label: string;
  next: StationStatus;
  variant: "action" | "danger";
  confirmText: string;
};

export function statusAction(status: StationStatus): StatusAction {
  switch (status) {
    case "setup":
      return {
        label: "تفعيل المحطة",
        next: "active",
        variant: "action",
        confirmText: "هل أنت متأكد من تفعيل هذه المحطة؟ ستظهر للزبائن وتبدأ عمليات المبيعات.",
      };
    case "active":
      return {
        label: "إيقاف المحطة",
        next: "suspended",
        variant: "danger",
        confirmText: "هل أنت متأكد من إيقاف هذه المحطة؟ ستتوقف الخدمة عن العمل وتختفي من تطبيق الزبائن.",
      };
    case "suspended":
      return {
        label: "إعادة التفعيل",
        next: "active",
        variant: "action",
        confirmText: "هل أنت متأكد من إعادة تفعيل هذه المحطة؟",
      };
  }
}

export type StatusReadinessItem = { key: string; label: string; done: boolean };

export function statusReadinessItems(d: ReadinessData): StatusReadinessItem[] {
  return [
    { key: "products", label: "المنتجات محددة", done: d.products >= 1 },
    { key: "equipment", label: "الخزانات والمضخات متصلة", done: d.tanks > 0 && d.pumps > 0 },
    { key: "prices", label: "الأسعار محددة", done: d.prices_set >= 1 },
    { key: "owner", label: "تسجيل دخول المالك", done: d.owner_signed_in },
    { key: "subscription", label: "الاشتراك مفعّل", done: d.subscription },
  ];
}
