// Presentational rules for the two-column station tile grid on the home page.
// No runtime imports — type-only, runs under node --test.
import type { Availability } from "./prices-rules";

export type TilePriceState = "price" | "limited" | "out" | "none";
type Crowd = "none" | "medium" | "high" | null;

/** Returns the last number found in the name (e.g. "90" from "بنزين 90"), else the trimmed name. */
export function shortFuelLabel(name: string): string {
  const trimmed = name.trim();
  const match = trimmed.match(/\d+/g);
  return match ? match[match.length - 1] : trimmed;
}

/** Returns the brand colour for a fuel product name. */
export function fuelColor(name: string): string {
  const t = name.trim();
  if (/90/.test(t)) return "#10B981";
  if (/95/.test(t)) return "#0284C7";
  if (/ديزل|مازوت/.test(t)) return "#15394F";
  return "#94A3B8";
}

/** Derives the price cell state. «unavailable» wins even when a price exists. */
export function tilePriceState(p: { price: string | null; availability: Availability | null }): TilePriceState {
  if (p.price === null) return "none";
  if (p.availability === "unavailable") return "out";
  if (p.availability === "limited") return "limited";
  return "price";
}

/** Short crowd descriptor for the tile meta line. */
export function crowdWord(c: Crowd): string | null {
  if (c === "medium") return "زحمة متوسطة";
  if (c === "high") return "زحمة شديدة";
  return null;
}

/** Joins distance and crowd word with « · »; returns null when both are absent. */
export function tileMetaLine(distance: string | undefined, crowd: Crowd): string | null {
  const word = crowdWord(crowd);
  const parts = [distance, word].filter(Boolean) as string[];
  return parts.length > 0 ? parts.join(" · ") : null;
}
