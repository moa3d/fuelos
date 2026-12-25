// Money as BigInt cents (numeric strings/numbers from the server → cents → string). No floats. No imports.
type Num = number | string;

export function cents(v: Num | null | undefined): bigint {
  if (v === null || v === undefined) return 0n;
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?/.exec(String(v).trim());
  if (!m) return 0n;
  const c = BigInt(m[2]) * 100n + BigInt((m[3] ?? "").padEnd(2, "0"));
  return m[1] ? -c : c;
}

export function centsStr(c: bigint): string {
  const neg = c < 0n; const a = neg ? -c : c;
  const frac = a % 100n;
  return `${neg ? "-" : ""}${a / 100n}${frac === 0n ? "" : `.${frac.toString().padStart(2, "0")}`}`;
}

export function absCents(c: bigint): bigint {
  return c < 0n ? -c : c;
}

/** Liters as BigInt thousandths (sales.liters/my_stations_overview's sold_liters are numeric(.,3)). */
export function litersMilli(v: Num | null | undefined): bigint {
  if (v === null || v === undefined) return 0n;
  const m = /^(-)?(\d+)(?:\.(\d{1,3}))?/.exec(String(v).trim());
  if (!m) return 0n;
  const milli = BigInt(m[2]) * 1000n + BigInt((m[3] ?? "").padEnd(3, "0"));
  return m[1] ? -milli : milli;
}

export function litersMilliStr(m: bigint): string {
  const neg = m < 0n; const a = neg ? -m : m;
  const frac = a % 1000n;
  return `${neg ? "-" : ""}${a / 1000n}${frac === 0n ? "" : `.${frac.toString().padStart(3, "0")}`}`;
}
