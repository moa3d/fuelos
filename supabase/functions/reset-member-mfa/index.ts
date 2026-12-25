// FuelOS — reset-member-mfa Edge Function: wires handler.ts to Supabase.
// Deployed WITH JWT verification: the caller is a signed-in platform admin.
// The service role is used only here, never in the apps (CLAUDE.md rule 7).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handle, type Deps } from "./handler.ts";
import { isSentryTest, reportError, sentryTestResponse } from "./sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

const deps: Deps = {
  onUnexpectedError: (e) => reportError("reset-member-mfa", e),
  async callerIsPlatformAdmin(jwt) {
    const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
      ...noSession, global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data, error } = await asCaller.auth.getUser(jwt);
    if (error || !data.user) return { error: "forbidden" };
    const check = await asCaller.rpc("is_platform_admin");
    return check.error || check.data !== true ? { error: "forbidden" } : { userId: data.user.id };
  },
  async isResettable(stationId, userId) {
    const staff = await admin.from("platform_staff").select("user_id").eq("user_id", userId).limit(1);
    if (staff.error) throw new Error(`platform_staff: ${staff.error.message}`);
    if (staff.data.length > 0) return false;
    const member = await admin.from("station_members").select("user_id")
      .eq("station_id", stationId).eq("user_id", userId).in("role", ["owner", "accountant"]).limit(1);
    if (member.error) throw new Error(`station_members: ${member.error.message}`);
    return member.data.length > 0;
  },
  async audit(row) {
    const { error } = await admin.from("audit_log").insert({
      actor_id: row.actor_id, station_id: row.station_id, action: "reset_mfa",
      entity: "station_members", entity_id: row.user_id, reason: row.reason,
    });
    if (error) throw new Error(`audit_log: ${error.message}`);
  },
  async removeFactors(userId) {
    const { data, error } = await admin.auth.admin.mfa.listFactors({ userId });
    if (error) throw new Error(`listFactors: ${error.message}`);
    for (const f of data.factors) {
      const gone = await admin.auth.admin.mfa.deleteFactor({ id: f.id, userId });
      if (gone.error) throw new Error(`deleteFactor: ${gone.error.message}`);
    }
    return data.factors.length;
  },
};

Deno.serve(async (req) => ((await isSentryTest(req)) ? await sentryTestResponse("reset-member-mfa") : await handle(req, deps)));
