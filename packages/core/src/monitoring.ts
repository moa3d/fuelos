import { isKnownError } from "./errors.ts";

// Sensitive key pattern — scrub from extra, breadcrumb data, and request fields.
const SENSITIVE = /pin|pass(word)?|token|secret|qr|totp|code|email|phone|name|authorization|cookie/i;

const NETWORK_MESSAGES = /Failed to fetch|NetworkError|Load failed/i;

export function isExpectedError(err: unknown, online: boolean): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as Record<string, unknown>;
  const code = typeof e.code === "string" ? e.code : undefined;
  const message = typeof e.message === "string" ? e.message : undefined;
  if (code && isKnownError(code)) return true;
  if (message && isKnownError(message)) return true;
  if (!online && message && NETWORK_MESSAGES.test(message)) return true;
  return false;
}

function scrubObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE.test(k)) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = scrubObject(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function scrubEvent<T extends object>(event: T): T {
  const e = { ...event } as Record<string, unknown>;

  // user: keep only id
  if (e.user && typeof e.user === "object") {
    const u = e.user as Record<string, unknown>;
    e.user = u.id !== undefined ? { id: u.id } : {};
  }

  // extra: scrub sensitive keys recursively
  if (e.extra && typeof e.extra === "object") {
    e.extra = scrubObject(e.extra as Record<string, unknown>);
  }

  // request: drop data, cookies, headers entirely
  if (e.request && typeof e.request === "object") {
    const r = { ...(e.request as Record<string, unknown>) };
    delete r.data;
    delete r.cookies;
    delete r.headers;
    e.request = r;
  }

  // breadcrumbs: scrub sensitive keys from each breadcrumb's data
  if (Array.isArray(e.breadcrumbs)) {
    e.breadcrumbs = (e.breadcrumbs as Array<Record<string, unknown>>).map((b) => {
      if (!b.data || typeof b.data !== "object") return b;
      return { ...b, data: scrubObject(b.data as Record<string, unknown>) };
    });
  }

  return e as T;
}

export type HttpBodyScope = "incomingRequest" | "outgoingRequest" | "incomingResponse" | "outgoingResponse";

export const FUELOS_DATA_COLLECTION: {
  userInfo: boolean;
  cookies: boolean;
  httpHeaders: boolean;
  httpBodies: Array<HttpBodyScope>;
  urlQueryParams: boolean;
  graphQL: { document: boolean; variables: boolean };
  genAI: { inputs: boolean; outputs: boolean };
  mcp: { inputs: boolean; outputs: boolean };
  databaseQueryData: boolean;
  queues: boolean;
  stackFrameVariables: boolean;
} = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
};

export const SENTRY_DSN = {
  customer: "https://a8abfb9f56ae6d11fa5a4e281668def3@o4512611635691520.ingest.de.sentry.io/4512611639296080",
  owner: "https://5123cc72a6a7ee86ce1bc005c1965181@o4512611635691520.ingest.de.sentry.io/4512611639492688",
  worker: "https://21a3f044cbce8bb8c84a394368a5d447@o4512611635691520.ingest.de.sentry.io/4512611639623760",
  admin: "https://33fdcddf2104a4bfeae71507abec0052@o4512611635691520.ingest.de.sentry.io/4512611639754832",
} as const;

export function fuelosBeforeSend<T extends { exception?: unknown }>(
  event: T,
  hint: { originalException?: unknown },
): T | null {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (isExpectedError(hint.originalException, online)) return null;
  return scrubEvent(event);
}
