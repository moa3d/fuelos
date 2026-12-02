"use client";
// The signed-in office user and the station they are working on, shared by every page behind the login.
import { createContext, useContext } from "react";
import type { Membership } from "@/lib/office";
import type { SectionKey } from "@fuelos/core";
import type { Gate } from "@/lib/features-rules";

export type OfficeContextValue = {
  userId: string;
  memberships: Membership[];
  current: Membership;
  switchStation: (stationId: string) => void;
  signOut: () => Promise<void>;
  /** True when the given section is active for this station. False while loading or on error. */
  hasSection: (key: SectionKey) => boolean;
  /** Gate for a section or array of sections (open if any). Null means unguarded path → "open". */
  featuresGate: (section: SectionKey | SectionKey[] | null) => Gate;
};

export const OfficeContext = createContext<OfficeContextValue | null>(null);

export function useOffice(): OfficeContextValue {
  const v = useContext(OfficeContext);
  if (!v) throw new Error("useOffice must be used inside the (app) layout");
  return v;
}
