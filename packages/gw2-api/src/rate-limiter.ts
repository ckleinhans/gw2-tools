/**
 * Token-bucket rate limiter.
 *
 * The GW2 API allows roughly 300 requests/minute per IP (more with an API
 * key); staying under a self-imposed budget avoids 429s in the first place.
 * Requests that arrive when the bucket is empty queue in FIFO order until
 * a token refills, rather than failing.
 */

export interface RateLimiter {
  /** Resolves when the caller may make one request. */
  acquire(): Promise<void>;
}

export type Sleep = (ms: number) => Promise<void>;

export const defaultSleep: Sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface TokenBucketOptions {
  /** Sustained refill rate. Default 300 (the documented per-IP budget). */
  requestsPerMinute?: number;
  /**
   * Bucket capacity, i.e. how large an instantaneous burst may be.
   * Defaults to `requestsPerMinute`.
   */
  burstCapacity?: number;
  /** Clock, injectable for tests. Defaults to `Date.now`. */
  now?: () => number;
  /** Sleep, injectable for tests. Defaults to a `setTimeout` promise. */
  sleep?: Sleep;
}

export class TokenBucketRateLimiter implements RateLimiter {
  readonly #capacity: number;
  readonly #refillPerMs: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  #tokens: number;
  #lastRefillMs: number;
  /** Serialises acquirers so queued requests proceed in FIFO order. */
  #queue: Promise<void> = Promise.resolve();

  constructor(options: TokenBucketOptions = {}) {
    const requestsPerMinute = options.requestsPerMinute ?? 300;
    if (!Number.isFinite(requestsPerMinute) || requestsPerMinute <= 0) {
      throw new RangeError(
        `requestsPerMinute must be a positive number, got ${requestsPerMinute}`,
      );
    }
    const capacity = options.burstCapacity ?? requestsPerMinute;
    if (!Number.isFinite(capacity) || capacity < 1) {
      throw new RangeError(`burstCapacity must be at least 1, got ${capacity}`);
    }
    this.#capacity = capacity;
    this.#refillPerMs = requestsPerMinute / 60_000;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#tokens = capacity;
    this.#lastRefillMs = this.#now();
  }

  acquire(): Promise<void> {
    const run = this.#queue.then(() => this.#take());
    // Keep the chain alive for the next acquirer even if this one fails.
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #take(): Promise<void> {
    for (;;) {
      this.#refill();
      if (this.#tokens >= 1) {
        this.#tokens -= 1;
        return;
      }
      const waitMs = Math.ceil((1 - this.#tokens) / this.#refillPerMs);
      await this.#sleep(waitMs);
    }
  }

  #refill(): void {
    const nowMs = this.#now();
    const elapsedMs = Math.max(0, nowMs - this.#lastRefillMs);
    this.#lastRefillMs = nowMs;
    this.#tokens = Math.min(
      this.#capacity,
      this.#tokens + elapsedMs * this.#refillPerMs,
    );
  }
}
