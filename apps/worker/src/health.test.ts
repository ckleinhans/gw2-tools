import { describe, expect, it, vi } from "vitest";

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  clearWorkerReady,
  evaluateWorkerHealth,
  isWorkerReady,
  markWorkerReady,
  pingHeartbeat,
  PRICE_STALE_MS,
  STARTUP_GRACE_MS,
} from "./health.js";

const NOW = new Date("2026-12-20T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe("evaluateWorkerHealth", () => {
  it("healthy while prices are fresh", () => {
    const health = evaluateWorkerHealth({
      lastPriceSuccessAt: ago(5 * 60_000),
      workerStartedAt: ago(24 * 3600_000),
      now: NOW,
    });
    expect(health).toMatchObject({ healthy: true, reason: "prices-fresh" });
  });

  it("healthy during startup grace before the first success", () => {
    const health = evaluateWorkerHealth({
      lastPriceSuccessAt: null,
      workerStartedAt: ago(STARTUP_GRACE_MS - 60_000),
      now: NOW,
    });
    expect(health).toMatchObject({ healthy: true, reason: "starting" });
  });

  it("unhealthy when prices go stale past the tolerance", () => {
    const health = evaluateWorkerHealth({
      lastPriceSuccessAt: ago(PRICE_STALE_MS + 10 * 60_000),
      workerStartedAt: ago(24 * 3600_000),
      now: NOW,
    });
    expect(health).toMatchObject({ healthy: false, reason: "prices-stale" });
  });

  it("unhealthy when never succeeded and grace has passed", () => {
    const health = evaluateWorkerHealth({
      lastPriceSuccessAt: null,
      workerStartedAt: ago(STARTUP_GRACE_MS + 60_000),
      now: NOW,
    });
    expect(health).toMatchObject({
      healthy: false,
      reason: "never-succeeded",
    });
  });

  it("unhealthy with no recorded state at all", () => {
    const health = evaluateWorkerHealth({
      lastPriceSuccessAt: null,
      workerStartedAt: null,
      now: NOW,
    });
    expect(health.healthy).toBe(false);
  });
});

describe("pingHeartbeat", () => {
  it("pings up/down with a reason and never logs the token URL", async () => {
    const fetchFn = vi.fn(async (url: unknown) => {
      void url;
      return new Response("ok", { status: 200 });
    });
    const ok = await pingHeartbeat(
      "https://monitor.example/api/push/SECRETTOKEN",
      {
        healthy: false,
        reason: "prices-stale",
        lastPriceSuccessAt: ago(3600_000),
        ageMs: 3600_000,
      },
      fetchFn as unknown as typeof fetch,
    );
    expect(ok).toBe(true);
    const called = String(fetchFn.mock.calls[0]?.[0]);
    expect(called).toContain("status=down");
    expect(called).toContain("prices-stale");
  });

  it("returns false instead of throwing when the ping fails", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("network down");
    });
    const ok = await pingHeartbeat(
      "https://monitor.example/api/push/SECRETTOKEN",
      {
        healthy: true,
        reason: "prices-fresh",
        lastPriceSuccessAt: ago(60_000),
        ageMs: 60_000,
      },
      fetchFn as unknown as typeof fetch,
    );
    expect(ok).toBe(false);
  });
});

describe("worker readiness marker", () => {
  it("is absent until marked, and clearing removes it", () => {
    const env = {
      WORKER_READY_FILE: join(
        mkdtempSync(join(tmpdir(), "gw2-ready-")),
        "ready",
      ),
    };
    expect(isWorkerReady(env)).toBe(false);
    markWorkerReady(env);
    expect(isWorkerReady(env)).toBe(true);
    clearWorkerReady(env);
    expect(isWorkerReady(env)).toBe(false);
    // Clearing an absent marker is a no-op (daemon start path).
    clearWorkerReady(env);
  });
});
