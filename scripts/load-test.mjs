#!/usr/bin/env node
// Read-only load test against the Supabase REST API (PostgREST RPC) for FuelOS.
// Plain Node, built-in fetch only — no new dependencies. Never prints or commits keys,
// passwords or tokens, and never touches a service-role key. Calls only:
//   - auth/v1/token (grant_type=password) — ONE sign-in as the demo owner, token reused everywhere
//   - rpc/public_stations, rpc/active_ads                      (anon key, "customer" traffic)
//   - rpc/station_customer_totals, rpc/station_pump_sales,
//     rpc/station_ledger_totals, rpc/company_unpaid_lots       (owner token, "owner" traffic)
// Never calls a Vercel URL, an Edge Function, or any other RPC.
//
// Supabase URL/key: read from NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in
// the environment first (set by CI); falls back to an existing local .env.local when running by hand.
//
// Usage: node scripts/load-test.mjs   (run from the repo root)

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// ---------- fixed config (hard limits are not configurable from the CLI on purpose) ----------
const STATION_ID = "257a0e79-72f1-4267-92f8-6829a0ee9dd4";
const DEMO_OWNER_EMAIL = "owner@demo.fuelos.app";
const DEMO_OWNER_PASSWORD = "FuelOS-demo-2026"; // demo/local account, documented in supabase/seed.sql — never logged

const REQUEST_TIMEOUT_MS = 10_000;
const PAUSE_MIN_MS = 500;
const PAUSE_MAX_MS = 1_500;
const CUSTOMER_SHARE = 0.8;

const STAGE_SIZES = [5, 10, 25, 50];
const STAGE_DURATION_MS = 60_000;
const STAGE_PAUSE_MS = 15_000;
const RAMP_MS = 10_000; // each stage's users start gradually over this window; excluded from percentiles

const MAX_USERS = 50;
const MAX_TOTAL_REQUESTS = 6_000;

const KILL_WINDOW_MS = 10_000;
const KILL_MIN_REQUESTS = 20;
const KILL_ERROR_RATE = 0.01;
const KILL_P95_MS = 2_000;

// ---------- env: Supabase URL + anon/publishable key ----------
// Environment variables first (CI sets these as repo secrets — both values are already public in
// the shipped browser bundles, never a service-role key). Falls back to a local .env.local for a
// by-hand run. Looked for by exact name only — never a service-role key, under any name.
const ENV_CANDIDATES = [
  "apps/owner-web/.env.local",
  "apps/admin/.env.local",
  "apps/customer/.env.local",
  "apps/worker/.env.local",
];
const URL_VAR = "NEXT_PUBLIC_SUPABASE_URL";
const KEY_VAR = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY";

function assertNotServiceRole() {
  if (/service.?role/i.test(KEY_VAR)) {
    throw new Error("refusing to use a variable whose name suggests a service-role key");
  }
}

function parseEnvFile(path) {
  const text = readFileSync(path, "utf8");
  const vars = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    vars[key] = value;
  }
  return vars;
}

function loadSupabaseConfig() {
  assertNotServiceRole();
  const envUrl = process.env[URL_VAR];
  const envKey = process.env[KEY_VAR];
  if (envUrl && envKey) {
    return { url: envUrl.replace(/\/+$/, ""), anonKey: envKey, source: "environment variables" };
  }
  for (const rel of ENV_CANDIDATES) {
    const path = resolve(process.cwd(), rel);
    if (!existsSync(path)) continue;
    const vars = parseEnvFile(path);
    const url = vars[URL_VAR];
    const key = vars[KEY_VAR];
    if (url && key) {
      return { url: url.replace(/\/+$/, ""), anonKey: key, source: rel };
    }
  }
  throw new Error(
    `could not find both ${URL_VAR} and ${KEY_VAR} in the environment or in any of: ${ENV_CANDIDATES.join(", ")}`,
  );
}

// ---------- tiny HTTP helpers ----------
async function pingRtt(url) {
  const started = performance.now();
  try {
    await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    // only timing matters here, not success
  }
  return performance.now() - started;
}

async function rpc(url, anonKey, token, name, params) {
  const started = performance.now();
  let status = 0;
  let bytes = 0;
  let ok = false;
  let errorKind;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    status = res.status;
    const text = await res.text();
    bytes = Buffer.byteLength(text, "utf8");
    ok = res.ok;
  } catch (e) {
    ok = false;
    errorKind = e?.name === "TimeoutError" || e?.name === "AbortError" ? "timeout" : "network_error";
  }
  const latencyMs = performance.now() - started;
  return { status, bytes, ok, latencyMs, errorKind };
}

async function signInOwner(url, anonKey) {
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: DEMO_OWNER_EMAIL, password: DEMO_OWNER_PASSWORD }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`demo owner sign-in failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  if (!data.access_token) throw new Error("demo owner sign-in: no access_token in response");
  return data.access_token;
}

function pauseMs() {
  return PAUSE_MIN_MS + Math.random() * (PAUSE_MAX_MS - PAUSE_MIN_MS);
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------- metrics ----------
// One flat list of every request's outcome, tagged with stage + rpc, for both the live kill-switch
// window and the final report's per-stage/per-RPC aggregation. `duringRamp` marks a request made in
// a stage's first RAMP_MS (gradual user start-up) — excluded from latency/rps/size, never from errors.
const records = [];
let totalRequests = 0;

function record(stage, name, outcome, rampEnd) {
  totalRequests++;
  const t = Date.now();
  records.push({
    t,
    stage,
    rpc: name,
    status: outcome.ok ? outcome.status : outcome.errorKind ?? outcome.status,
    latencyMs: outcome.latencyMs,
    bytes: outcome.bytes,
    ok: outcome.ok,
    duringRamp: rampEnd !== undefined && t < rampEnd,
  });
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function killSwitchTripped() {
  const now = Date.now();
  const recent = records.filter((r) => now - r.t <= KILL_WINDOW_MS);
  if (recent.length < KILL_MIN_REQUESTS) return false;
  const errors = recent.filter((r) => !r.ok).length;
  const errorRate = errors / recent.length;
  const lat = recent.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p95 = percentile(lat, 95);
  if (errorRate > KILL_ERROR_RATE || p95 > KILL_P95_MS) {
    return { errorRate, p95, windowCount: recent.length };
  }
  return false;
}

// ---------- run state / stop conditions ----------
let stopped = false;
let stopReason;

function stopAll(reason) {
  if (stopped) return;
  stopped = true;
  stopReason = reason;
}

process.on("SIGINT", () => {
  stopAll("Ctrl+C (SIGINT)");
});

function checkKillSwitch() {
  const tripped = killSwitchTripped();
  if (tripped) {
    stopAll(
      `kill-switch: ${tripped.windowCount} requests in the last 10s, error rate ${(tripped.errorRate * 100).toFixed(1)}%, p95 ${tripped.p95.toFixed(0)}ms`,
    );
    return true;
  }
  return false;
}

// ---------- virtual users ----------
async function customerLoop(url, anonKey, stage, stageDeadline, rampEnd, startDelayMs) {
  if (startDelayMs > 0) await sleep(startDelayMs);
  while (!stopped && Date.now() < stageDeadline && totalRequests < MAX_TOTAL_REQUESTS) {
    const r1 = await rpc(url, anonKey, anonKey, "public_stations", {});
    record(stage, "public_stations", r1, rampEnd);
    if (checkKillSwitch()) return;
    if (stopped || Date.now() >= stageDeadline || totalRequests >= MAX_TOTAL_REQUESTS) return;
    await sleep(pauseMs());
    if (stopped || Date.now() >= stageDeadline || totalRequests >= MAX_TOTAL_REQUESTS) return;

    const r2 = await rpc(url, anonKey, anonKey, "active_ads", {});
    record(stage, "active_ads", r2, rampEnd);
    if (checkKillSwitch()) return;
    if (stopped || Date.now() >= stageDeadline || totalRequests >= MAX_TOTAL_REQUESTS) return;
    await sleep(pauseMs());
  }
}

async function ownerLoop(url, anonKey, ownerToken, stage, stageDeadline, rampEnd, startDelayMs) {
  if (startDelayMs > 0) await sleep(startDelayMs);
  const now = new Date();
  const from30 = new Date(now.getTime() - 30 * 86_400_000);
  const dayStr = (d) => d.toISOString().slice(0, 10);
  const calls = [
    ["station_customer_totals", { p_station: STATION_ID }],
    ["station_pump_sales", { p_station: STATION_ID, p_from: from30.toISOString(), p_to: now.toISOString() }],
    ["station_ledger_totals", { p_station: STATION_ID, p_from_day: dayStr(from30), p_end_day: dayStr(now) }],
    ["company_unpaid_lots", { p_station: STATION_ID }],
  ];
  let i = 0;
  while (!stopped && Date.now() < stageDeadline && totalRequests < MAX_TOTAL_REQUESTS) {
    const [name, params] = calls[i % calls.length];
    i++;
    const r = await rpc(url, anonKey, ownerToken, name, params);
    record(stage, name, r, rampEnd);
    if (checkKillSwitch()) return;
    if (stopped || Date.now() >= stageDeadline || totalRequests >= MAX_TOTAL_REQUESTS) return;
    await sleep(pauseMs());
  }
}

// ---------- reporting ----------
function fmtUTC(ms) {
  return new Date(ms).toISOString();
}

function reportStage(stage, startMs, endMs, rampMs = 0) {
  const rows = records.filter((r) => r.stage === stage);
  const byRpc = new Map();
  for (const r of rows) {
    if (!byRpc.has(r.rpc)) byRpc.set(r.rpc, []);
    byRpc.get(r.rpc).push(r);
  }
  console.log(`\n--- Stage: ${stage} ---`);
  console.log(`  start (UTC): ${fmtUTC(startMs)}`);
  console.log(`  end   (UTC): ${fmtUTC(endMs)}`);
  if (rampMs > 0) console.log(`  (first ${rampMs / 1000}s is the gradual ramp-up — excluded from latency/rps/size below, errors still counted)`);
  const totalDurationSec = Math.max(0.001, (endMs - startMs) / 1000);
  const steadyDurationSec = Math.max(0.001, totalDurationSec - rampMs / 1000);
  for (const [name, list] of byRpc) {
    const steady = list.filter((r) => !r.duringRamp);
    const lat = steady.map((r) => r.latencyMs).sort((a, b) => a - b);
    const errors = list.filter((r) => !r.ok); // counted across ALL requests, including the ramp-up
    const byStatus = new Map();
    for (const e of errors) byStatus.set(e.status, (byStatus.get(e.status) ?? 0) + 1);
    const avgBytes = steady.length > 0 ? steady.reduce((s, r) => s + r.bytes, 0) / steady.length : 0;
    console.log(`  ${name}:`);
    console.log(`    requests: ${list.length} total, ${steady.length} steady-state; errors: ${errors.length} (${[...byStatus.entries()].map(([k, v]) => `${k}:${v}`).join(", ") || "none"})`);
    console.log(`    [steady-state] p50=${percentile(lat, 50).toFixed(0)}ms p95=${percentile(lat, 95).toFixed(0)}ms p99=${percentile(lat, 99).toFixed(0)}ms max=${(lat.at(-1) ?? 0).toFixed(0)}ms`);
    console.log(`    [steady-state] rps=${(steady.length / steadyDurationSec).toFixed(2)}, avg response size=${avgBytes.toFixed(0)} bytes`);
  }
}

// ---------- main ----------
async function main() {
  console.log("FuelOS read-only load test — starting");

  let config;
  try {
    config = loadSupabaseConfig();
  } catch (e) {
    console.error(`SETUP ERROR: ${e.message}`);
    process.exit(1);
  }
  console.log(`Loaded Supabase URL and anon key from ${config.source} (values never printed).`);
  console.log(`Station: ${STATION_ID}`);

  const rtt = await pingRtt(config.url);
  console.log(`Network round-trip time to Supabase: ${rtt.toFixed(0)}ms`);

  let ownerToken;
  try {
    ownerToken = await signInOwner(config.url, config.anonKey);
    console.log("Signed in as demo owner once (token reused, never printed).");
  } catch (e) {
    console.error(`SETUP ERROR: ${e.message}`);
    process.exit(1);
  }

  // ---------- smoke test: one call per RPC ----------
  console.log("\n=== Smoke test (one call per RPC) ===");
  const smokeStart = Date.now();
  const now = new Date();
  const from30 = new Date(now.getTime() - 30 * 86_400_000);
  const dayStr = (d) => d.toISOString().slice(0, 10);
  const smokeCalls = [
    ["public_stations", {}, config.anonKey],
    ["active_ads", {}, config.anonKey],
    ["station_customer_totals", { p_station: STATION_ID }, ownerToken],
    ["station_pump_sales", { p_station: STATION_ID, p_from: from30.toISOString(), p_to: now.toISOString() }, ownerToken],
    ["station_ledger_totals", { p_station: STATION_ID, p_from_day: dayStr(from30), p_end_day: dayStr(now) }, ownerToken],
    ["company_unpaid_lots", { p_station: STATION_ID }, ownerToken],
  ];
  let smokeFailed = false;
  for (const [name, params, token] of smokeCalls) {
    const r = await rpc(config.url, config.anonKey, token, name, params);
    record("smoke", name, r);
    const label = r.ok ? "OK" : "FAIL";
    console.log(`  ${name}: ${label} (status ${r.status}, ${r.latencyMs.toFixed(0)}ms)`);
    if (!r.ok) smokeFailed = true;
  }
  const smokeEnd = Date.now();
  reportStage("smoke", smokeStart, smokeEnd);

  if (smokeFailed) {
    console.error("\nSmoke test FAILED — at least one RPC did not return 200. Stopping before the staged load.");
    process.exit(1);
  }
  console.log("\nSmoke test passed — all RPCs returned 200.");

  // ---------- staged load ----------
  for (const size of STAGE_SIZES) {
    if (stopped) break;
    const clampedSize = Math.min(size, MAX_USERS);
    const customers = Math.round(clampedSize * CUSTOMER_SHARE);
    const owners = clampedSize - customers;
    const stageName = `${clampedSize}-users`;
    console.log(`\n=== Stage: ${stageName} (${customers} customers, ${owners} owners, 60s, ramping up over ${RAMP_MS / 1000}s) ===`);

    const stageStart = Date.now();
    const stageDeadline = stageStart + STAGE_DURATION_MS;
    const rampEnd = stageStart + RAMP_MS;
    const vuSpecs = [
      ...Array.from({ length: customers }, () => "customer"),
      ...Array.from({ length: owners }, () => "owner"),
    ];
    const vus = vuSpecs.map((type, idx) => {
      const startDelayMs = vuSpecs.length > 1 ? (idx / vuSpecs.length) * RAMP_MS : 0;
      return type === "customer"
        ? customerLoop(config.url, config.anonKey, stageName, stageDeadline, rampEnd, startDelayMs)
        : ownerLoop(config.url, config.anonKey, ownerToken, stageName, stageDeadline, rampEnd, startDelayMs);
    });
    await Promise.all(vus);
    const stageEnd = Date.now();
    reportStage(stageName, stageStart, stageEnd, RAMP_MS);

    if (stopped) {
      console.log(`\nStopped during/after stage ${stageName}: ${stopReason}`);
      break;
    }
    if (totalRequests >= MAX_TOTAL_REQUESTS) {
      stopAll(`reached the hard cap of ${MAX_TOTAL_REQUESTS} total requests`);
      console.log(`\nStopped after stage ${stageName}: ${stopReason}`);
      break;
    }
    const nextIdx = STAGE_SIZES.indexOf(size) + 1;
    if (nextIdx < STAGE_SIZES.length) {
      console.log(`\nPausing ${STAGE_PAUSE_MS / 1000}s before the next stage...`);
      await sleep(STAGE_PAUSE_MS);
    }
  }

  // ---------- final summary ----------
  const totalBytes = records.reduce((s, r) => s + r.bytes, 0);
  console.log("\n=== Summary ===");
  console.log(`Total requests: ${totalRequests}`);
  console.log(`Total data downloaded: ${(totalBytes / 1024).toFixed(1)} KB`);
  console.log(`Stopped early: ${stopped ? `yes — ${stopReason}` : "no (completed all stages normally)"}`);
  process.exit(0);
}

main().catch((e) => {
  console.error("UNEXPECTED ERROR:", e.message);
  process.exit(1);
});
