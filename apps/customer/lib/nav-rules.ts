// Pure routing rules for the five-tab bottom bar.
// No runtime imports — type-only, runs under node --test.

export type TabKey = "home" | "invoices" | "card" | "rewards" | "account";

export type NavTab = {
  key: TabKey;
  label: string;
  icon: string;
  href: string;
};

export const NAV_TABS: readonly NavTab[] = [
  { key: "home",     label: "الرئيسية", icon: "home",    href: "/" },
  { key: "invoices", label: "فواتيري",  icon: "receipt", href: "/invoices" },
  { key: "card",     label: "بطاقتي",   icon: "qr",      href: "/card" },
  { key: "rewards",  label: "المكافآت", icon: "gift",    href: "/rewards" },
  { key: "account",  label: "حسابي",    icon: "user",    href: "/account" },
];

/** Segment-boundary prefix: "/invoices" matches "/invoices" and "/invoices/42" but not "/invoicesx". */
function matchSeg(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(root + "/");
}

/** Returns the tab key that owns the current pathname, or null for unrecognized routes. */
export function activeTab(pathname: string): TabKey | null {
  if (matchSeg(pathname, "/invoices")) return "invoices";
  if (matchSeg(pathname, "/card")) return "card";
  if (matchSeg(pathname, "/rewards")) return "rewards";
  if (
    matchSeg(pathname, "/account") ||
    matchSeg(pathname, "/vehicles") ||
    matchSeg(pathname, "/complaints")
  )
    return "account";
  if (
    pathname === "/" ||
    matchSeg(pathname, "/station") ||
    matchSeg(pathname, "/ads")
  )
    return "home";
  return null;
}

const PRIVATE_TABS = new Set<TabKey>(["invoices", "card", "rewards", "account"]);

/** Returns the navigation href for a tab; redirects guests to /login for private tabs. */
export function tabHref(key: TabKey, signedIn: boolean): string {
  if (!signedIn && PRIVATE_TABS.has(key)) return "/login";
  return NAV_TABS.find((t) => t.key === key)!.href;
}
