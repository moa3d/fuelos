// Pure helpers — no runtime imports beyond this directory. Type-only import from @fuelos/core is allowed.
import type { SectionKey } from "@fuelos/core";

export type FeatureState =
  | { stationId: string; status: "ready"; features: ReadonlySet<SectionKey> }
  | { stationId: string; status: "error" }
  | null;

export type Gate = "open" | "locked" | "loading" | "error";

/**
 * Returns the section key (or keys, meaning "open if any") that guards a given pathname.
 * Uses whole-segment matching: /salesforce does NOT match "sales".
 * Returns null for unguarded paths (dashboard, complaints, settings, etc.)
 */
export function sectionForPath(pathname: string): SectionKey | SectionKey[] | null {
  // Extract the first path segment after the leading slash.
  // e.g. "/sales/abc" → "sales", "/salesforce" → "salesforce"
  const segment = pathname.split("/")[1] ?? "";

  switch (segment) {
    case "sales":
    case "approvals":
      return "sales";
    case "tanks":
      return "inventory";
    case "prices":
      return ["publish", "sales"];
    case "ledger":
    case "expenses":
      return "accounting";
    case "customers":
      return "debts";
    case "reports":
      return "reports";
    // offers and loyalty pages don't have top-level nav routes yet
    case "offers":
      return "offers";
    case "loyalty":
      return "loyalty";
    default:
      return null;
  }
}

/**
 * Decides the access gate for the given section in the current feature state.
 * - null section always → "open" (unguarded path)
 * - null state with section → "loading"
 * - stationId mismatch → "loading" (state is for a different station)
 * - error state → "error"
 * - ready state: any of the requested sections present → "open", else "locked"
 */
export function featureGate(
  state: FeatureState,
  stationId: string,
  section: SectionKey | SectionKey[] | null,
): Gate {
  if (section === null) return "open";
  if (state === null) return "loading";
  if (state.stationId !== stationId) return "loading";
  if (state.status === "error") return "error";
  const sections = Array.isArray(section) ? section : [section];
  return sections.some((s) => state.features.has(s)) ? "open" : "locked";
}
