// Pure helpers for station section switches. No runtime imports beyond sibling .ts files.
import type { StationSection } from "@fuelos/core";

/** Which sections were turned on or off between two states. */
export function describeChange(
  before: readonly StationSection[],
  after: readonly StationSection[],
): { turnedOn: StationSection[]; turnedOff: StationSection[] } {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const turnedOn = after.filter((k) => !beforeSet.has(k));
  const turnedOff = before.filter((k) => !afterSet.has(k));
  return { turnedOn, turnedOff };
}
