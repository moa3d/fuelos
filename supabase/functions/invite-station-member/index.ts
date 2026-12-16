// FuelOS — invite-station-member Edge Function: wires handler.ts to Supabase.
// Deployed WITH JWT verification: the caller is the signed-in owner (owner-web O11).
// The service role is used only here, never in the apps (CLAUDE.md rule 7).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handle, type Deps } from "./handler.ts";
import { isSentryTest, reportError, sentryTestResponse } from "./sentry.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, noSession);

// One-time invite links, built by Supabase but NOT emailed (the project has no email sender yet).
// The app turns { token_hash, type } into its own /welcome link. Only for accounts that never signed in.
async function inviteLink(email: string, fullName?: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "invite", email, options: { data: { full_name: fullName } } });
  if (error || !data.user || !data.properties?.hashed_token) return { error: error?.message ?? "no link" } as const;
  return { userId: data.user.id, login: { token_hash: data.properties.hashed_token, type: "invite" as const } } as const;
}

const deps: Deps = {
  onUnexpectedError: (e) => reportError("invite-station-member", e),
  async callerIsOwner(jwt, stationId) {
    const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
      ...noSession, global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data, error } = await asCaller.auth.getUser(jwt);
    if (error || !data.user) return { error: "forbidden" };
    const check = await asCaller.rpc("require_role", { p_station: stationId, p_roles: ["owner"] });
    return check.error ? { error: "forbidden" } : { userId: data.user.id };
  },
  async findUserByEmail(email) {
    const { data, error } = await admin.rpc("user_id_by_email", { p_email: email });
    if (error) throw new Error(`user_id_by_email: ${error.message}`);
    return (data as string | null) ?? null;
  },
  async createInviteLink(email, displayName) {
    return await inviteLink(email, displayName);
  },
  async loginLinkFor(userId) {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (error || !data.user?.email) return { error: error?.message ?? "no user" };
    if (data.user.email_confirmed_at || data.user.last_sign_in_at) return { error: "already_active" };
    const made = await inviteLink(data.user.email);
    return "error" in made ? made : { login: made.login };
  },
  async createAttendant(email, displayName) {
    const { data, error } = await admin.auth.admin.createUser({
      email, email_confirm: true, user_metadata: { full_name: displayName },
    });
    return error || !data.user ? { error: error?.message ?? "no user" } : { userId: data.user.id };
  },
  async memberStatus(stationId, userId) {
    const { data, error } = await admin.from("station_members").select("status")
      .eq("station_id", stationId).eq("user_id", userId).maybeSingle();
    if (error) throw new Error(`station_members: ${error.message}`);
    return (data?.status ?? null) as "active" | "invited" | "suspended" | null;
  },
  async insertMember(row) {
    const { error } = await admin.from("station_members").insert(row);
    if (error) throw new Error(`insert station_members: ${error.message}`);
  },
  async audit(row) {
    const { error } = await admin.from("audit_log").insert(row);
    if (error) console.error(`audit_log: ${error.message}`);   // the membership exists; don't fail the invite
  },
  newId: () => crypto.randomUUID(),
};

Deno.serve(async (req) => ((await isSentryTest(req)) ? await sentryTestResponse("invite-station-member") : await handle(req, deps)));
