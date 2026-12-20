import { describe, expect, it } from "vitest";

import { TokenBucketRateLimiter } from "./rate-limiter.js";
import { fakeClock } from "./test-utils.js";

describe("TokenBucketRateLimiter", () => {
  it("allows a burst up to capacity, then queues until refill", async () => {
    const clock = fakeClock();
    const limiter = new TokenBucketRateLimiter({
      requestsPerMinute: 60, // 1 token/second
      burstCapacity: 2,
      now: clock.now,
      sleep: clock.sleep,
    });

    await limiter.acquire();
    await limiter.acquire();
    expect(clock.sleeps).toEqual([]);

    await limiter.acquire();
    expect(clock.sleeps).toEqual([1000]);
  });

  it("refills over time, capped at capacity", async () => {
    const clock = fakeClock();
    const limiter = new TokenBucketRateLimiter({
      requestsPerMinute: 60,
      burstCapacity: 2,
      now: clock.now,
      sleep: clock.sleep,
    });

    await limiter.acquire();
    await limiter.acquire();
    clock.advance(60_000); // would refill 60 tokens; capped at 2

    await limiter.acquire();
    await limiter.acquire();
    expect(clock.sleeps).toEqual([]);

    await limiter.acquire();
    expect(clock.sleeps).toEqual([1000]);
  });

  it("serves queued acquirers in FIFO order", async () => {
    const clock = fakeClock();
    const limiter = new TokenBucketRateLimiter({
      requestsPerMinute: 60,
      burstCapacity: 1,
      now: clock.now,
      sleep: clock.sleep,
    });

    const order: number[] = [];
    await Promise.all(
      [1, 2, 3].map(async (n) => {
        await limiter.acquire();
        order.push(n);
      }),
    );
    expect(order).toEqual([1, 2, 3]);
    expect(clock.sleeps).toEqual([1000, 1000]);
  });

  it("defaults to 300 requests per minute", async () => {
    const clock = fakeClock();
    const limiter = new TokenBucketRateLimiter({
      burstCapacity: 1,
      now: clock.now,
      sleep: clock.sleep,
    });

    await limiter.acquire();
    await limiter.acquire();
    // 300/min refills one token every 200ms.
    expect(clock.sleeps).toEqual([200]);
  });

  it("rejects invalid configuration", () => {
    expect(() => new TokenBucketRateLimiter({ requestsPerMinute: 0 })).toThrow(
      RangeError,
    );
    expect(() => new TokenBucketRateLimiter({ burstCapacity: 0 })).toThrow(
      RangeError,
    );
  });
});
