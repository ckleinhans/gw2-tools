import { existsSync, rmSync, writeFileSync } from "node:fs";

import { getAppState, type DbExecutor } from "./context.js";
import { errorFields, logEvent } from "./log.js";

/**
 * Worker liveness/staleness signals (docs/observability.md). Silent
 * cron death is this system's classic failure mode, so two independent
 * signals watch the same underlying fact — `sync-prices` keeps
 * succeeding (it runs every minute; a full catalog cycle is ~10):
 *
 * 1. Docker healthcheck (`worker healthcheck`, run by compose): exit 0
 *    only once this container's daemon has finished the startup
 *    bootstrap (migrations/seed/roles) and started the scheduler —
 *    proven by a readiness marker file the daemon writes then, since
 *    the healthcheck is a separate process and database state alone
 *    cannot tell a fresh container from the previous one — and while
 *    the last price success is fresh, or during a bounded startup
 *    grace (first ingestion takes a while). The web tier depends on
 *    this healthcheck, so it never starts before bootstrap completes.
 * 2. Optional heartbeat push to an external monitor: pings `up`
 *    only while prices are fresh, `down` when stale, and stops
 *    pinging entirely if the process dies — the monitor alerts either way.
 *
 * Thresholds: prices are stale at 30 min without a success (plan
 * recommendation; ~3 missed catalog cycles). The healthcheck allows
 * 35 min so a slow-but-alive cycle does not flap the container state.
 */

export const PRICE_STALE_MS = 30 * 60_000;
export const HEALTHCHECK_PRICE_TOLERANCE_MS = 35 * 60_000;
export const STARTUP_GRACE_MS = 45 * 60_000;
export const HEARTBEAT_INTERVAL_MS = 60_000;

export interface WorkerHealthInput {
  /** ISO timestamp of last sync-prices success, if any. */
  lastPriceSuccessAt: string | null;
  /** ISO timestamp the current daemon started, if recorded. */
  workerStartedAt: string | null;
  now: Date;
}

export interface WorkerHealth {
  healthy: boolean;
  reason: "prices-fresh" | "starting" | "prices-stale" | "never-succeeded";
  lastPriceSuccessAt: string | null;
  ageMs: number | null;
}

function parseTime(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function evaluateWorkerHealth(
  input: WorkerHealthInput,
  toleranceMs: number = HEALTHCHECK_PRICE_TOLERANCE_MS,
): WorkerHealth {
  const nowMs = input.now.getTime();
  const successMs = parseTime(input.lastPriceSuccessAt);
  const startedMs = parseTime(input.workerStartedAt);
  const ageMs = successMs === null ? null : nowMs - successMs;
  if (ageMs !== null && ageMs <= toleranceMs) {
    return {
      healthy: true,
      reason: "prices-fresh",
      lastPriceSuccessAt: input.lastPriceSuccessAt,
      ageMs,
    };
  }
  // Startup grace: a fresh daemon (first deploy, long bootstrap) has
  // not had a fair chance to complete a price cycle yet.
  if (startedMs !== null && nowMs - startedMs <= STARTUP_GRACE_MS) {
    return {
      healthy: true,
      reason: "starting",
      lastPriceSuccessAt: input.lastPriceSuccessAt,
      ageMs,
    };
  }
  return {
    healthy: false,
    reason: successMs === null ? "never-succeeded" : "prices-stale",
    lastPriceSuccessAt: input.lastPriceSuccessAt,
    ageMs,
  };
}

/** Readiness marker path (container-local; compose mounts /tmp tmpfs). */
export function workerReadyFile(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.WORKER_READY_FILE ?? "/tmp/gw2-tools-worker-ready";
}

/** Remove any stale marker; called before bootstrap on daemon start. */
export function clearWorkerReady(
  env: Record<string, string | undefined> = process.env,
): void {
  rmSync(workerReadyFile(env), { force: true });
}

/** Write the marker: bootstrap done, scheduler up. */
export function markWorkerReady(
  env: Record<string, string | undefined> = process.env,
): void {
  writeFileSync(workerReadyFile(env), `${new Date().toISOString()}\n`);
}

export function isWorkerReady(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return existsSync(workerReadyFile(env));
}

export async function readWorkerHealth(
  db: DbExecutor,
  now: Date,
  toleranceMs?: number,
): Promise<WorkerHealth> {
  const [lastPriceSuccessAt, workerStartedAt] = await Promise.all([
    getAppState<string>(db, "job:sync-prices:last_success_at"),
    getAppState<string>(db, "worker:started_at"),
  ]);
  return evaluateWorkerHealth(
    {
      lastPriceSuccessAt: lastPriceSuccessAt ?? null,
      workerStartedAt: workerStartedAt ?? null,
      now,
    },
    toleranceMs,
  );
}

/**
 * One heartbeat push ping. The URL contains the monitor token: it is never
 * logged, and failures are logged without it. Returns whether the
 * ping was delivered (for tests); the daemon ignores the result —
 * a missed ping is itself the alert signal.
 */
export async function pingHeartbeat(
  pushUrl: string,
  health: WorkerHealth,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const url = new URL(pushUrl);
    url.searchParams.set("status", health.healthy ? "up" : "down");
    url.searchParams.set(
      "msg",
      health.healthy
        ? health.reason
        : `${health.reason} lastPriceSuccessAt=${health.lastPriceSuccessAt ?? "never"}`,
    );
    const response = await fetchFn(url, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      logEvent("warn", "heartbeat ping rejected", {
        status: response.status,
      });
      return false;
    }
    return true;
  } catch (error) {
    logEvent("warn", "heartbeat ping failed", errorFields(error));
    return false;
  }
}

/**
 * Start the daemon heartbeat when HEARTBEAT_PUSH_URL is configured.
 * Returns a stop function; a no-op when unconfigured.
 */
export function startHeartbeat(
  db: DbExecutor,
  env: Record<string, string | undefined> = process.env,
): () => void {
  const pushUrl = env.HEARTBEAT_PUSH_URL;
  if (!pushUrl) return () => {};
  logEvent("info", "heartbeat enabled", {
    intervalMs: HEARTBEAT_INTERVAL_MS,
    priceStaleMs: PRICE_STALE_MS,
  });
  const tick = async () => {
    try {
      const health = await readWorkerHealth(db, new Date(), PRICE_STALE_MS);
      await pingHeartbeat(pushUrl, health);
    } catch (error) {
      // Database unreachable: do not ping. The monitor's push timeout is the
      // alert; pinging "down" would also work but conflates causes.
      logEvent("warn", "heartbeat skipped", errorFields(error));
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
