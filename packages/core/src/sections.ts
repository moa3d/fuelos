// Per-station dashboard sections (feature switches). Enforced by the database; apps only draw the locks.
export const STATION_SECTIONS = ["publish", "offers", "sales", "inventory", "debts", "accounting", "reports", "loyalty"] as const;
export type StationSection = (typeof STATION_SECTIONS)[number];
export type SectionKey = StationSection | "multi_station";

/** Same words as the owner navigation. */
export const SECTION_LABEL: Record<SectionKey, string> = {
  publish: "نشر الأسعار والحالة",
  offers: "العروض",
  sales: "المبيعات والمناوبات",
  inventory: "الخزانات والمخزون",
  debts: "العملاء والديون",
  accounting: "القيود والمصاريف",
  reports: "التقارير والتحليلات",
  loyalty: "برنامج الولاء",
  multi_station: "عدة محطات",
};

/** Sections that cannot be on unless "sales" is on. */
export const SALES_DEPENDENTS: readonly StationSection[] = ["debts", "accounting", "reports"];

export const FEATURE_DISABLED_MESSAGE = "هذا القسم غير مفعّل لمحطتك، تواصل مع FuelOS لتفعيله";

/** Known keys only, in STATION_SECTIONS order, no duplicates. */
export function normalizeSections(input: readonly string[]): StationSection[] {
  const set = new Set(input);
  return STATION_SECTIONS.filter((k) => set.has(k));
}

/** The SALES_DEPENDENTS present in the set. */
export function dependentsOn(sections: readonly StationSection[]): StationSection[] {
  return SALES_DEPENDENTS.filter((k) => sections.includes(k));
}

/** False for a dependent while "sales" is absent. */
export function canEnable(sections: readonly StationSection[], key: StationSection): boolean {
  return !SALES_DEPENDENTS.includes(key) || sections.includes("sales");
}

/** Off "sales" also drops its dependents; on for a blocked dependent returns the set unchanged. */
export function applyToggle(sections: readonly StationSection[], key: StationSection, on: boolean): StationSection[] {
  const current = normalizeSections(sections);
  if (on) return canEnable(current, key) ? normalizeSections([...current, key]) : current;
  const drop = new Set<StationSection>([key]);
  if (key === "sales") for (const d of SALES_DEPENDENTS) drop.add(d);
  return current.filter((k) => !drop.has(k));
}
