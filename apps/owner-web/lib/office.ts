// Who may use the office app: active owners, accountants and shift managers of a station (RLS-scoped reads).
// Attendants use the worker app; platform staff get the admin app later.
import { withTimeout } from "@fuelos/core";
import { supabase } from "./supabase";

export type OfficeRole = "owner" | "accountant" | "shift_manager";
export type Membership = { stationId: string; stationName: string; currencyLabel: string; role: OfficeRole; displayName: string };

const CURRENCY_LABELS: Record<string, string> = { SYP: "ل.س" };

export type OfficeAccess =
  | { kind: "office"; userId: string; memberships: Membership[] }
  | { kind: "attendant-only" }
  | { kind: "none" }
  | { kind: "signed-out" }
  | { kind: "error" };

export const ROLE_LABEL: Record<OfficeRole, string> = {
  owner: "صاحب المحطة",
  accountant: "محاسب",
  shift_manager: "مدير مناوبة",
};

export async function officeAccess(): Promise<OfficeAccess> {
  const { data: { session } } = await withTimeout(supabase().auth.getSession(), 10_000);
  const userId = session?.user.id;
  if (!userId) return { kind: "signed-out" };
  // activates any 'invited' membership from invite-station-member before reading the roster below, so a
  // freshly-invited owner/accountant/shift manager sees the app right after signing in, not after a reload
  try {
    await supabase().rpc("accept_station_invites").abortSignal(AbortSignal.timeout(5_000));
  } catch { /* best-effort */ }
  const { data, error } = await supabase()
    .from("station_members")
    .select("station_id, role, status, display_name, stations(name, currency_code)")
    .eq("user_id", userId)
    .eq("status", "active")
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) return { kind: "error" };
  const rows = (data ?? []) as unknown as {
    station_id: string; role: string; display_name: string; stations: { name: string; currency_code: string } | null;
  }[];
  const memberships = rows
    .filter((r) => r.role === "owner" || r.role === "accountant" || r.role === "shift_manager")
    .map((r) => ({
      stationId: r.station_id, stationName: r.stations?.name ?? "", role: r.role as OfficeRole, displayName: r.display_name,
      currencyLabel: CURRENCY_LABELS[r.stations?.currency_code ?? ""] ?? r.stations?.currency_code ?? "",
    }));
  if (memberships.length > 0) return { kind: "office", userId, memberships };
  return rows.some((r) => r.role === "attendant") ? { kind: "attendant-only" } : { kind: "none" };
}
