import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  ACCOUNT_SCOPES,
  RECOMMENDED_SCOPES,
  type AccountScope,
} from "@/lib/account-types";

/**
 * Account session cookie (Component 9).
 *
 * The user's GW2 API key is never stored anywhere: it is used once,
 * server-side, to mint a scoped, expiring subtoken via
 * /v2/createsubtoken, and then discarded. What the browser holds is
 * that subtoken, inside a signed httpOnly cookie:
 *
 * - httpOnly: page JavaScript cannot read it, so an XSS bug cannot
 *   exfiltrate it (it could still make same-origin requests while
 *   the session lives — the CSP and short expiry bound that).
 * - Scoped: the subtoken carries only the intersection of the key's
 *   permissions with the scopes this site uses, and is restricted
 *   to the account endpoints this site calls (URL allowlist).
 * - Expiring: 2 hours, matching the cookie Max-Age. Subtokens cannot
 *   be revoked upstream; expiry (or deleting the parent key on
 *   account.arena.net) is the revocation story, which is why the
 *   lifetime is short. "Forget" clears the cookie and the
 *   server-side cache entry immediately.
 * - Signed: HMAC-SHA256 over the payload so a planted/tampered
 *   cookie (e.g. cookie tossing from a sibling subdomain) is
 *   rejected before it reaches the GW2 API. The signing secret is
 *   ACCOUNT_SESSION_SECRET when set; otherwise a per-process random
 *   secret (sessions then die on restart — acceptable for the
 *   single-container deployment, and fail-closed).
 * - SameSite=Strict + Secure in production. Route handlers also
 *   check Origin on POSTs as CSRF defence in depth.
 */

export const SESSION_COOKIE = "gw2_account_session";
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export interface AccountSession {
  /** The scoped subtoken. Secret: never log, never return to clients. */
  subtoken: string;
  scopes: AccountScope[];
  accountName: string;
  /** Epoch ms when the subtoken expires. */
  expiresAt: number;
}

interface SessionPayload {
  v: 1;
  subtoken: string;
  scopes: AccountScope[];
  accountName: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __gw2SessionSecret?: Buffer;
};

function signingSecret(
  env: Record<string, string | undefined> = process.env,
): Buffer {
  const configured = env.ACCOUNT_SESSION_SECRET;
  if (configured && configured.length >= 16) {
    return Buffer.from(configured, "utf8");
  }
  globalStore.__gw2SessionSecret ??= randomBytes(32);
  return globalStore.__gw2SessionSecret;
}

function sign(
  payloadB64: string,
  env?: Record<string, string | undefined>,
): string {
  return createHmac("sha256", signingSecret(env))
    .update(payloadB64)
    .digest("base64url");
}

export function encodeSession(
  session: AccountSession,
  env?: Record<string, string | undefined>,
): string {
  const payload: SessionPayload = { v: 1, ...session };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `${payloadB64}.${sign(payloadB64, env)}`;
}

/** Parse + verify a cookie value; null on any tampering/expiry/shape issue. */
export function decodeSession(
  value: string | undefined | null,
  now: number = Date.now(),
  env?: Record<string, string | undefined>,
): AccountSession | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  const expected = sign(payloadB64, env);
  const given = Buffer.from(signature, "utf8");
  const want = Buffer.from(expected, "utf8");
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return null;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload !== "object" || payload === null) return null;
  const candidate = payload as Partial<SessionPayload>;
  if (
    candidate.v !== 1 ||
    typeof candidate.subtoken !== "string" ||
    candidate.subtoken.length === 0 ||
    typeof candidate.accountName !== "string" ||
    typeof candidate.expiresAt !== "number" ||
    !Array.isArray(candidate.scopes) ||
    !candidate.scopes.every((scope) =>
      (ACCOUNT_SCOPES as readonly string[]).includes(scope),
    )
  ) {
    return null;
  }
  if (candidate.expiresAt <= now) return null;
  return {
    subtoken: candidate.subtoken,
    scopes: candidate.scopes as AccountScope[],
    accountName: candidate.accountName,
    expiresAt: candidate.expiresAt,
  };
}

/** Read the session from a request's Cookie header, if valid. */
export function sessionFromRequest(
  request: Request,
  now: number = Date.now(),
  env?: Record<string, string | undefined>,
): AccountSession | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      return decodeSession(part.slice(eq + 1).trim(), now, env);
    }
  }
  return null;
}

export function sessionCookieHeader(
  session: AccountSession,
  now: number = Date.now(),
  env: Record<string, string | undefined> = process.env,
): string {
  const maxAge = Math.max(0, Math.floor((session.expiresAt - now) / 1000));
  return [
    `${SESSION_COOKIE}=${encodeSession(session, env)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    ...(env.NODE_ENV === "production" ? ["Secure"] : []),
    `Max-Age=${maxAge}`,
  ].join("; ");
}

export function clearSessionCookieHeader(
  env: Record<string, string | undefined> = process.env,
): string {
  return [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    ...(env.NODE_ENV === "production" ? ["Secure"] : []),
    "Max-Age=0",
  ].join("; ");
}

/** Recommended scopes absent from a granted set (degraded features). */
export function missingScopes(
  granted: readonly AccountScope[],
): AccountScope[] {
  return RECOMMENDED_SCOPES.filter((scope) => !granted.includes(scope));
}
