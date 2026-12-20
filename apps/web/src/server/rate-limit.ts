/**
 * In-process sliding-window rate limiter for the account (API-key)
 * endpoints.
 *
 * This is a first line of defence, not the whole story: it is
 * per-process, so it resets on restart and does not coordinate
 * across instances. The deployment is a single web container behind
 * an edge proxy; the edge should carry the coarse limits (edge
 * rate-limiting rules on /api/account* and /api/craft — see
 * README.md), and this limiter bounds abuse that reaches the
 * origin regardless of edge configuration.
 *
 * Client identity: forwarded IP headers are spoofable when the
 * origin is directly reachable, so they are only trusted when the
 * operator sets TRUST_PROXY_HEADERS=true (the reverse proxy
 * deployment, where the origin has no public route). Without it,
 * every caller shares one bucket — fail-closed, still usable for a
 * small site, and impossible to bypass by forging headers.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Milliseconds until the oldest hit leaves the window (0 if allowed). */
  retryAfterMs: number;
}

const MAX_KEYS = 10_000;

export class SlidingWindowLimiter {
  readonly #hits = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  check(key: string, maxHits: number, windowMs: number): RateLimitResult {
    const now = this.#now();
    const cutoff = now - windowMs;
    let hits = this.#hits.get(key);
    if (!hits) {
      if (this.#hits.size >= MAX_KEYS) this.#prune(cutoff);
      // Still full of live keys: fail closed rather than grow unbounded.
      if (this.#hits.size >= MAX_KEYS) {
        return { allowed: false, retryAfterMs: windowMs };
      }
      hits = [];
      this.#hits.set(key, hits);
    }
    while (hits.length > 0 && (hits[0] ?? 0) <= cutoff) hits.shift();
    if (hits.length >= maxHits) {
      return {
        allowed: false,
        retryAfterMs: Math.max(0, (hits[0] ?? now) + windowMs - now),
      };
    }
    hits.push(now);
    return { allowed: true, retryAfterMs: 0 };
  }

  #prune(cutoff: number): void {
    for (const [key, hits] of this.#hits) {
      while (hits.length > 0 && (hits[0] ?? 0) <= cutoff) hits.shift();
      if (hits.length === 0) this.#hits.delete(key);
    }
  }
}

/** Process-wide limiter shared by the account routes. */
const globalStore = globalThis as typeof globalThis & {
  __gw2AccountLimiter?: SlidingWindowLimiter;
};
export function accountLimiter(): SlidingWindowLimiter {
  globalStore.__gw2AccountLimiter ??= new SlidingWindowLimiter();
  return globalStore.__gw2AccountLimiter;
}

/**
 * Rate-limit identity for a request. See the module comment: proxy
 * headers are honoured only with TRUST_PROXY_HEADERS=true.
 */
export function clientKey(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.TRUST_PROXY_HEADERS === "true") {
    const cf = request.headers.get("cf-connecting-ip")?.trim();
    if (cf) return `ip:${cf}`;
    const forwarded = request.headers.get("x-forwarded-for");
    const first = forwarded?.split(",")[0]?.trim();
    if (first) return `ip:${first}`;
  }
  return "ip:direct";
}
