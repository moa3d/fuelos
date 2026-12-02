/** "USD" → "$", "SYP" → "ل.س", otherwise the code itself. */
export function currencyLabel(code: string): string {
  if (code === "USD") return "$";
  if (code === "SYP") return "ل.س";
  return code;
}
