// Latin digits everywhere, with a thousands separator: 1,250.
const numberFmt = new Intl.NumberFormat("en-US");
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
// «الخميس 24 سبتمبر»: Arabic names, Latin digits
const dayFmt = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long" });

export function formatNumber(value: number, fractionDigits?: number): string {
  if (fractionDigits === undefined) return numberFmt.format(value);
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits,
  }).format(value);
}

/**
 * Money arrives from the database as a numeric string (never a float); format it without
 * parsing through floating point. «ل.س» (or the station currency label) goes after the number.
 */
export function formatMoney(amount: string, currencyLabel = "ل.س"): string {
  const [int, frac] = amount.trim().replace(/^-/, "").split(".");
  const sign = amount.trim().startsWith("-") ? "-" : "";
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fracPart = frac && /[1-9]/.test(frac) ? `.${frac}` : "";
  return `${sign}${grouped}${fracPart} ${currencyLabel}`;
}

/**
 * Liters arrive from the database as a numeric string; format without parsing through floating
 * point (mirrors formatMoney, without a currency suffix — callers add «لتر»).
 */
export function formatLiters(value: string): string {
  const [int, frac] = value.trim().replace(/^-/, "").split(".");
  const sign = value.trim().startsWith("-") ? "-" : "";
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const trimmedFrac = frac?.replace(/0+$/, "") ?? "";
  const fracPart = trimmedFrac ? `.${trimmedFrac}` : "";
  return `${sign}${grouped}${fracPart}`;
}

/** «تعبئة واحدة» / «تعبئتان» / «N تعبئات» (3–10) / «N تعبئة» (0, 11+) — Arabic number agreement for
 * "fill", shared by every fills-count note in both the worker and owner apps. */
export function fillsText(n: number): string {
  if (n === 1) return "تعبئة واحدة";
  if (n === 2) return "تعبئتان";
  if (n >= 3 && n <= 10) return `${n} تعبئات`;
  return `${n} تعبئة`;
}

/** Same as fillsText, but the dual takes its genitive form («تعبئتين») — after a preposition like «في»
 * or «من». The 1 / 3–10 / 11+ forms don't show case marking in ordinary written Arabic, so only the
 * dual actually differs from fillsText. */
export function fillsTextGenitive(n: number): string {
  if (n === 2) return "تعبئتين";
  return fillsText(n);
}

/** HH:MM in the device's local time, Latin digits. */
export function formatTime(value: string | Date): string {
  return timeFmt.format(typeof value === "string" ? new Date(value) : value);
}

/** «الخميس 24 سبتمبر» (Arabic day and month names, Latin digits). */
export function formatDay(value: string | Date): string {
  const parts = dayFmt.formatToParts(typeof value === "string" ? new Date(value) : value);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}
