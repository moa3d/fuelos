// push-dispatch: called only by the two Postgres triggers (complaints,
// station_promos) via pg_net -- never by any app client. Authenticated
// by a shared secret header, not a Supabase JWT (verify_jwt=false).
//
// event_type "complaint": notifies the station's subscribed OWNER
// devices (owner_push_subscriptions, scoped to station_id).
// event_type "promo": notifies every subscribed CUSTOMER device
// (customer_push_subscriptions, no scoping -- broadcast to all).
//
// Any push endpoint the push service reports as gone (410/404) is
// deleted at the end of the send -- see "anti-goals" in the design spec.
//
// Scale (2026-12-18): answers 202 at once and sends in the background
// (EdgeRuntime.waitUntil), reading subscribers 500 at a time and sending
// 100 at a time with a 10 s timeout each. Unexpected failures are reported
// to Sentry (project fuelos-edge) via ./sentry.ts.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { isSentryTest, reportError, sentryTestResponse } from "./sentry.ts";

// Public by design (it ships in every subscribing browser's own
// PushManager.subscribe call too) -- safe as a literal, unlike the
// private key below.
const VAPID_PUBLIC_KEY = "BH8BkhUxGLwyuQ0j4W1sOtbnBXAaC2YOC0r_b7QA-i6poRsOOsjEKgv89vZMYup7a9pYtPevtkL4nS9RlbILhVY";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const PUSH_DISPATCH_SECRET = Deno.env.get("PUSH_DISPATCH_SECRET")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

webpush.setVapidDetails("mailto:support@fuelos.app", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

type PushSub = { endpoint: string; p256dh: string; auth_key: string };

// Scale (2026-12-18): a promo goes to every subscribed customer. Read them 500 at a time and send 100 at a time,
// each send with a 10 s timeout, so memory and open connections stay flat however many customers subscribe.
const PAGE = 500;
const BATCH = 100;
const SEND_TIMEOUT_MS = 10_000;

/** Sends one batch; returns the endpoints the push service says are gone (410/404). */
async function sendBatch(subs: PushSub[], payload: string): Promise<string[]> {
  const results = await Promise.allSettled(
    subs.map((s) =>
      webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } },
        payload,
        { timeout: SEND_TIMEOUT_MS, TTL: 24 * 60 * 60 },
      )
    ),
  );
  const gone: string[] = [];
  results.forEach((r, i) => {
    if (r.status !== "rejected") return;
    const status = (r.reason as { statusCode?: number })?.statusCode;
    if (status === 410 || status === 404) gone.push(subs[i].endpoint);
  });
  return gone;
}

/** Sends to every subscription in `table` (optionally one station), page by page; then removes gone endpoints. */
async function sendToAll(table: string, payload: string, stationId?: string): Promise<{ sent: number; removed: number }> {
  const gone: string[] = [];
  let sent = 0;
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select("endpoint, p256dh, auth_key").order("endpoint").range(from, from + PAGE - 1);
    if (stationId) q = q.eq("station_id", stationId);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    const page = (data ?? []) as PushSub[];
    for (let i = 0; i < page.length; i += BATCH) {
      gone.push(...(await sendBatch(page.slice(i, i + BATCH), payload)));
    }
    sent += page.length;
    if (page.length < PAGE) break;
  }
  // delete after the loop: deleting while paging would shift the pages and skip subscribers
  for (let i = 0; i < gone.length; i += BATCH) {
    await supabase.from(table).delete().in("endpoint", gone.slice(i, i + BATCH));
  }
  return { sent, removed: gone.length };
}

async function work(event: Record<string, unknown>): Promise<void> {
  if (event.event_type === "complaint") {
    const title = event.kind === "price_report" ? "بلاغ سعر جديد" : "شكوى زبون جديدة";
    const body = (event.subject && String(event.subject).slice(0, 120)) ||
      (event.kind === "price_report" ? "تحقق من السعر المعروض بمحطتك" : "زبون جديد يحتاج متابعتك");
    await sendToAll("owner_push_subscriptions", JSON.stringify({ title, body, url: "/complaints" }), String(event.station_id));
    return;
  }
  if (event.event_type === "promo") {
    const { data: station } = await supabase.from("stations").select("name").eq("id", event.station_id).single();
    const title = station?.name ? `عرض جديد من ${station.name}` : "عرض جديد";
    const body = String(event.title ?? "اضغط لعرض التفاصيل").slice(0, 120);
    const r = await sendToAll("customer_push_subscriptions", JSON.stringify({ title, body, url: `/station/${event.station_id}` }));
    console.log("promo push", r);
  }
}

async function handle(req: Request): Promise<Response> {
  if (req.headers.get("x-push-secret") !== PUSH_DISPATCH_SECRET) {
    return new Response("forbidden", { status: 403 });
  }
  const event = await req.json();
  if (event.event_type !== "complaint" && event.event_type !== "promo") {
    return new Response("ignored", { status: 200 });
  }
  // Answer the database trigger at once (pg_net gives up after 5 s) and send in the background.
  const job = work(event).catch(async (e) => {
    console.error("push-dispatch failed", e instanceof Error ? e.message : String(e));
    await reportError("push-dispatch", e);
  });
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(job);
  else await job;
  return new Response("accepted", { status: 202 });
}

Deno.serve(async (req: Request) => {
  if (await isSentryTest(req)) return await sentryTestResponse("push-dispatch");
  try {
    return await handle(req);
  } catch (e) {
    console.error("push-dispatch failed", e instanceof Error ? e.message : String(e));
    await reportError("push-dispatch", e);
    return new Response("error", { status: 500 });
  }
});
