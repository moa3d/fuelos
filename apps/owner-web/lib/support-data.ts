// Supabase calls for support tickets (support_tickets table, screen /support).
import { errorMessage } from "@fuelos/core";
import type { TicketPriority, TicketStatus } from "./support-rules.ts";
import { supabase } from "./supabase.ts";

export type TicketRow = {
  id: string;
  number: number;
  subject: string;
  priority: TicketPriority;
  status: TicketStatus;
  createdAt: string;
};

export type Outcome = { ok: true } | { ok: false; message: string };

const LIST_MAX = 100;

export async function loadTickets(stationId: string): Promise<TicketRow[]> {
  const { data, error } = await supabase()
    .from("support_tickets")
    .select("id, number, subject, priority, status, created_at")
    .eq("station_id", stationId)
    .order("created_at", { ascending: false })
    .limit(LIST_MAX);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    number: r.number as number,
    subject: r.subject as string,
    priority: r.priority as TicketPriority,
    status: r.status as TicketStatus,
    createdAt: r.created_at as string,
  }));
}

export async function submitTicket(
  stationId: string,
  userId: string,
  subject: string,
  priority: TicketPriority,
): Promise<Outcome> {
  const { error } = await supabase()
    .from("support_tickets")
    .insert({ station_id: stationId, opened_by: userId, subject, priority });
  if (error) return { ok: false, message: errorMessage(error.message) };
  return { ok: true };
}
