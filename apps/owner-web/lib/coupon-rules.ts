// Pure helpers — no runtime imports.
const COUPON_RE = /^[A-Z0-9-]{3,20}$/;

/** Trims and uppercases a raw coupon string. */
export function normalizeCoupon(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Returns true iff the code matches ^[A-Z0-9-]{3,20}$. */
export function isValidCoupon(code: string): boolean {
  return COUPON_RE.test(code);
}
