import { appState, jobRuns } from "@gw2-tools/db";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { jobLockKey, PgAdvisoryLock, runJob, type PoolLike } from "./runner.js";
import {
  denyingLock,
  fakeContext,
  freshDb,
  grantingLock,
} from "./test-utils.js";

describe("runJob", () => {
  it("records success with rows/details and staleness state", async () => {
    const db = await freshDb();
    const logs: string[] = [];
    const outcome = await runJob(
      "sync-items",
      async () => ({ rowsProcessed: 7, details: { mode: "full" } }),
      fakeContext(db, { log: (message) => logs.push(message) }),
      {},
      grantingLock,
    );
    // Start line first, so a long run is visible before it finishes.
    expect(logs).toEqual(["job sync-items start", "job sync-items success"]);
    expect(outcome).toMatchObject({ status: "success", rowsProcessed: 7 });
    const runs = await db.select().from(jobRuns);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      jobName: "sync-items",
      status: "success",
      rowsProcessed: 7,
      details: { mode: "full" },
    });
    expect(runs[0]?.finishedAt).not.toBeNull();
    const state = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "job:sync-items:last_success_at"));
    expect(state[0]?.value).toBe("2026-12-20T12:34:56.000Z");
  });

  it("records errors and reports them in the outcome", async () => {
    const db = await freshDb();
    const outcome = await runJob(
      "sync-prices",
      async () => {
        throw new Error("api exploded");
      },
      fakeContext(db),
      {},
      grantingLock,
    );
    expect(outcome).toEqual({ status: "error", error: "api exploded" });
    const runs = await db.select().from(jobRuns);
    expect(runs[0]).toMatchObject({
      status: "error",
      error: "api exploded",
    });
    expect(runs[0]?.finishedAt).not.toBeNull();
    // No staleness update on failure.
    expect(await db.select().from(appState)).toHaveLength(0);
  });

  it("records skipped when the advisory lock is held", async () => {
    const db = await freshDb();
    let ran = false;
    const outcome = await runJob(
      "sync-prices",
      async () => {
        ran = true;
        return { rowsProcessed: 0, details: {} };
      },
      fakeContext(db),
      {},
      denyingLock,
    );
    expect(outcome.status).toBe("skipped");
    expect(ran).toBe(false);
    const runs = await db.select().from(jobRuns).orderBy(asc(jobRuns.id));
    expect(runs[0]?.status).toBe("skipped");
  });
});

describe("PgAdvisoryLock", () => {
  it("locks on a dedicated client and unlocks on release", async () => {
    const queries: string[] = [];
    let released = false;
    const pool: PoolLike = {
      connect: async () => ({
        query: async <T>(text: string) => {
          queries.push(text);
          return { rows: [{ locked: true }] as T[] };
        },
        release: () => {
          released = true;
        },
      }),
    };
    const lock = new PgAdvisoryLock(pool);
    const release = await lock.acquire("sync-prices");
    expect(release).not.toBeNull();
    expect(queries[0]).toContain("pg_try_advisory_lock");
    await release?.();
    expect(queries[1]).toContain("pg_advisory_unlock");
    expect(released).toBe(true);
  });

  it("returns null and releases the client when already locked", async () => {
    let released = false;
    const pool: PoolLike = {
      connect: async () => ({
        query: async <T>() => ({ rows: [{ locked: false }] as T[] }),
        release: () => {
          released = true;
        },
      }),
    };
    const lock = new PgAdvisoryLock(pool);
    expect(await lock.acquire("sync-prices")).toBeNull();
    expect(released).toBe(true);
  });

  it("derives stable distinct keys per job", () => {
    expect(jobLockKey("sync-prices")).toBe(jobLockKey("sync-prices"));
    expect(jobLockKey("sync-prices")).not.toBe(jobLockKey("sync-items"));
  });
});
