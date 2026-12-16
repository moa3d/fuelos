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
// deleted immediately -- see "anti-goals" in the design spec.
//
// Unexpected failures are reported to Sentry (project fuelos-edge) via
// ./sentry.ts; the caller (pg_net) still gets a plain 500.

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

async function sendAll(subs: PushSub[], payload: string, cleanupTable: string) {
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } },
          payload,
        );
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 410 || status === 404) {
          await supabase.from(cleanupTable).delete().eq("endpoint", s.endpoint);
        }
      }
    }),
  );
}

async function handle(req: Request): Promise<Response> {
  if (req.headers.get("x-push-secret") !== PUSH_DISPATCH_SECRET) {
    return new Response("forbidden", { status: 403 });
  }

  const event = await req.json();

  if (event.event_type === "complaint") {
    const { data: subs } = await supabase
      .from("owner_push_subscriptions")
      .select("endpoint, p256dh, auth_key")
      .eq("station_id", event.station_id);

    const title = event.kind === "price_report" ? "بلاغ سعر جديد" : "شكوى زبون جديدة";
    const body = (event.subject && String(event.subject).slice(0, 120)) ||
      (event.kind === "price_report" ? "تحقق من السعر المعروض بمحطتك" : "زبون جديد يحتاج متابعتك");
    const payload = JSON.stringify({ title, body, url: "/complaints" });

    await sendAll(subs ?? [], payload, "owner_push_subscriptions");
    return new Response("ok", { status: 200 });
  }

  if (event.event_type === "promo") {
    const [{ data: subs }, { data: station }] = await Promise.all([
      supabase.from("customer_push_subscriptions").select("endpoint, p256dh, auth_key"),
      supabase.from("stations").select("name").eq("id", event.station_id).single(),
    ]);

    const title = station?.name ? `عرض جديد من ${station.name}` : "عرض جديد";
    const body = String(event.title ?? "اضغط لعرض التفاصيل").slice(0, 120);
    const payload = JSON.stringify({ title, body, url: `/station/${event.station_id}` });

    await sendAll(subs ?? [], payload, "customer_push_subscriptions");
    return new Response("ok", { status: 200 });
  }

  return new Response("ignored", { status: 200 });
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
