"use client";
import { useEffect } from "react";
import { notifyOnline, syncNow } from "@/lib/outbox";
import { reconcileShift } from "@/lib/shift-sync";
import { supabase } from "@/lib/supabase";
import { db } from "@/lib/db";

const EVERY_MS = 30_000;

/**
 * Sends the outbox while the app is open (then re-reads the shift from the server): on start, when the
 * connection returns, when the window gets focus, after sign-in, and every 30 s. iOS has no Background Sync, so nothing runs when closed.
 */
export function SyncRunner() {
  useEffect(() => {
    // send what waits, then learn what the owner decided about the shift (only when nothing of it is unsent)
    const kick = () => void syncNow().then(() => reconcileShift()).catch(() => undefined);
    // "online" is the one signal that directly contradicts a network backoff's premise — unlike
    // focus/visibility, it clears a stale wait first and only THEN kicks, so the kick's own read of
    // the outbox never races the clear and sees a wait that's already gone.
    const onOnline = () => { void notifyOnline().then(kick); };
    const onVisible = () => { if (document.visibilityState === "visible") kick(); };
    kick();
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", kick);
    document.addEventListener("visibilitychange", onVisible);
    // Skip the tick when nothing is waiting — avoids a pointless RPC round-trip every 30 s while the
    // device is idle. The online / focus / visibilitychange triggers still fire unconditionally.
    const timerTick = async () => {
      if (await db.outbox.where("status").anyOf(["pending", "retrying"]).count() === 0) {
        void reconcileShift().catch(() => undefined);
        return;
      }
      kick();
    };
    const timer = setInterval(() => void timerTick(), EVERY_MS);
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") kick();
    });
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", kick);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
      data.subscription.unsubscribe();
    };
  }, []);
  return null;
}
