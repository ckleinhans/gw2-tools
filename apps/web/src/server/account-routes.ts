import { redactSecrets } from "@gw2-tools/gw2-api";

import type { AccountSessionStatus } from "@/lib/account-types";
import {
  accountOverviewBodySchema,
  accountSessionBodySchema,
  ApiError,
  CACHE,
  jsonError,
  jsonOk,
  parseBody,
} from "@/server/api";
import {
  createAccountSession,
  defaultAccountDeps,
  evictAccountCache,
  getAccountContext,
  verifyTurnstile,
  type AccountDeps,
} from "@/server/account";
import {
  clearSessionCookieHeader,
  missingScopes,
  sessionCookieHeader,
  sessionFromRequest,
  type AccountSession,
} from "@/server/account-session";
import { logEvent } from "@/server/log";
import {
  accountLimiter,
  clientKey,
  type SlidingWindowLimiter,
} from "@/server/rate-limit";

/**
 * HTTP handlers for the account endpoints, separated from the route
 * files so tests can inject a mocked GW2 API client, clock, limiter,
 * and environment. No live network in tests.
 *
 * Every handler: POST-only (keys and session actions never ride in
 * URLs), JSON bodies, Origin check when the browser sends one
 * (CSRF defence in depth alongside SameSite=Strict), in-process
 * rate limits, no-store responses, generic errors. Request bodies
 * are never logged; unexpected errors are logged as a redacted
 * one-liner (the API key and subtoken are redacted if present).
 */

export interface AccountRouteDeps extends AccountDeps {
  limiter: SlidingWindowLimiter;
  env: Record<string, string | undefined>;
  turnstileFetch: typeof fetch;
}

export function defaultAccountRouteDeps(): AccountRouteDeps {
  return {
    ...defaultAccountDeps(),
    limiter: accountLimiter(),
    env: process.env,
    turnstileFetch: fetch,
  };
}

const LIMITS = {
  /** Key validation + subtoken mint: the abuse-sensitive endpoint. */
  sessionCreate: { max: 10, windowMs: 10 * 60 * 1000 },
  /** Overview fetch (mostly cache hits) and status/forget. */
  accountRead: { max: 60, windowMs: 60 * 1000 },
  /** Account-aware craft solving. */
  accountCraft: { max: 60, windowMs: 60 * 1000 },
} as const;

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) return; // Non-browser caller; cookie still required.
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new ApiError(403, "bad_origin", "Cross-origin request rejected.");
  }
  const host = request.headers.get("host");
  if (!host || originHost !== host) {
    throw new ApiError(403, "bad_origin", "Cross-origin request rejected.");
  }
}

export function enforceRateLimit(
  deps: AccountRouteDeps,
  request: Request,
  bucket: string,
  limit: { max: number; windowMs: number },
  extraKey = "",
): void {
  const key = `${bucket}:${clientKey(request, deps.env)}${extraKey}`;
  const result = deps.limiter.check(key, limit.max, limit.windowMs);
  if (!result.allowed) {
    throw new ApiError(
      429,
      "rate_limited",
      "Too many requests; try again shortly.",
      Math.max(1, Math.ceil(result.retryAfterMs / 1000)),
    );
  }
}

/** Wrap a handler: generic errors, redacted logging, no body logging. */
async function handle(
  secrets: () => readonly string[],
  fn: () => Promise<Response>,
): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) {
      // An expired/rejected session clears the cookie so the UI
      // returns to the connect form instead of retrying forever.
      const clear =
        error.code === "session_expired"
          ? { "Set-Cookie": clearSessionCookieHeader() }
          : {};
      return jsonError(error, clear);
    }
    const message = error instanceof Error ? error.message : "unknown error";
    logEvent("error", "account route failed", {
      errorMessage: redactSecrets(message, secrets()),
    });
    return jsonError(
      new ApiError(503, "unavailable", "Account features are unavailable."),
    );
  }
}

function statusOf(session: AccountSession | null): AccountSessionStatus {
  if (!session) {
    return {
      connected: false,
      accountName: null,
      scopes: [],
      missingScopes: missingScopes([]),
      expiresAt: null,
    };
  }
  return {
    connected: true,
    accountName: session.accountName,
    scopes: session.scopes,
    missingScopes: missingScopes(session.scopes),
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}

function requireSession(
  request: Request,
  deps: AccountRouteDeps,
): AccountSession {
  const session = sessionFromRequest(request, deps.now(), deps.env);
  if (!session) {
    throw new ApiError(
      401,
      "no_session",
      "No account session. Connect your GW2 API key first.",
    );
  }
  return session;
}

/**
 * POST /api/account/session — validate the pasted key, mint the
 * scoped subtoken, set the httpOnly cookie, return status+overview.
 * The key is discarded after minting (see server/account.ts).
 */
export async function postAccountSession(
  request: Request,
  deps: AccountRouteDeps = defaultAccountRouteDeps(),
): Promise<Response> {
  let apiKey = "";
  return handle(
    () => [apiKey],
    async () => {
      assertSameOrigin(request);
      enforceRateLimit(deps, request, "session-create", LIMITS.sessionCreate);
      const body = await parseBody(request, accountSessionBodySchema);
      apiKey = body.apiKey;
      const ip = clientKey(request, deps.env);
      await verifyTurnstile(body.turnstileToken, ip.replace(/^ip:/, ""), {
        secret: deps.env.TURNSTILE_SECRET_KEY,
        fetchImpl: deps.turnstileFetch,
      });
      const { session, context } = await createAccountSession(apiKey, deps);
      apiKey = ""; // Discard before building the response.
      return jsonOk(
        { status: statusOf(session), overview: context.overview },
        CACHE.account,
        200,
        { "Set-Cookie": sessionCookieHeader(session, deps.now(), deps.env) },
      );
    },
  );
}

/** GET /api/account/session — cheap status from the signed cookie. */
export async function getAccountSession(
  request: Request,
  deps: AccountRouteDeps = defaultAccountRouteDeps(),
): Promise<Response> {
  return handle(
    () => [],
    async () => {
      enforceRateLimit(deps, request, "account-read", LIMITS.accountRead);
      const session = sessionFromRequest(request, deps.now(), deps.env);
      return jsonOk({ status: statusOf(session) }, CACHE.account);
    },
  );
}

/**
 * DELETE /api/account/session — forget: clear the cookie and evict
 * the server-side cache. The subtoken itself cannot be revoked
 * upstream; it expires within its 2-hour lifetime (documented in
 * the UI privacy text).
 */
export async function deleteAccountSession(
  request: Request,
  deps: AccountRouteDeps = defaultAccountRouteDeps(),
): Promise<Response> {
  return handle(
    () => [],
    async () => {
      assertSameOrigin(request);
      enforceRateLimit(deps, request, "account-read", LIMITS.accountRead);
      const session = sessionFromRequest(request, deps.now(), deps.env);
      if (session) evictAccountCache(session.subtoken);
      return jsonOk({ status: statusOf(null) }, CACHE.account, 200, {
        "Set-Cookie": clearSessionCookieHeader(deps.env),
      });
    },
  );
}

/** POST /api/account — overview for the session (cached 5 minutes). */
export async function postAccountOverview(
  request: Request,
  deps: AccountRouteDeps = defaultAccountRouteDeps(),
): Promise<Response> {
  let subtoken = "";
  return handle(
    () => [subtoken],
    async () => {
      assertSameOrigin(request);
      const session = requireSession(request, deps);
      subtoken = session.subtoken;
      enforceRateLimit(
        deps,
        request,
        "account-read",
        LIMITS.accountRead,
        `:${session.accountName}`,
      );
      const body = await parseBody(request, accountOverviewBodySchema);
      const context = await getAccountContext(session, deps, {
        refresh: body.refresh,
      });
      return jsonOk(
        { status: statusOf(session), overview: context.overview },
        CACHE.account,
      );
    },
  );
}

/**
 * Resolve the account context for an account-aware craft request.
 * Throws ApiError(401) without a valid session.
 */
export async function accountContextForCraft(
  request: Request,
  deps: AccountRouteDeps = defaultAccountRouteDeps(),
) {
  assertSameOrigin(request);
  const session = requireSession(request, deps);
  enforceRateLimit(
    deps,
    request,
    "account-craft",
    LIMITS.accountCraft,
    `:${session.accountName}`,
  );
  const context = await getAccountContext(session, deps);
  return { session, context };
}
