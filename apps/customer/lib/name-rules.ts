// Pure validation rules for the «ما اسمك؟» name step.
// No runtime imports — runs under node --test.

/** Trims and collapses inner whitespace to a single space. */
export function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** Returns a validation error message, or null if the name is valid. */
export function nameError(raw: string): string | null {
  const n = normalizeName(raw);
  if (n.length === 0) return "اكتب اسمك";
  if ([...n].length < 2) return "الاسم قصير جداً";
  if ([...n].length > 40) return "الاسم طويل جداً (40 حرفاً كحد أقصى)";
  return null;
}

/** True when the customer has no usable name and must be prompted. */
export function needsName(name: string | null | undefined): boolean {
  return !name || name.trim().length === 0;
}

/**
 * Returns the redirect target only when it is a safe internal path:
 * starts with a single "/", contains no backslash, and is not /name (or /name?…).
 * Everything else falls back to "/".
 */
export function safeNext(next: string | null | undefined): string {
  if (!next) return "/";
  if (!next.startsWith("/")) return "/";
  if (next.startsWith("//")) return "/";
  if (next.includes("\\")) return "/";
  if (next === "/name" || next.startsWith("/name?") || next.startsWith("/name/")) return "/";
  return next;
}
