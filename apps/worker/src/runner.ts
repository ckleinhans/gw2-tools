import { jobRuns } from "@gw2-tools/db";
import { eq } from "drizzle-orm";
import {
  setAppState,
  type JobContext,
  type JobFn,
  type JobOptions,
} from "./context.js";

/**
 * Per-job overlap protection. Production uses a Postgres session-level
 * advisory lock held on a dedicated pooled connection for the whole job,
 * so two worker processes (or a CLI run racing the scheduler) can never
 * run the same job at once. Tests inject a fake.
 */
export interface LockProvider {
  /** Returns a release function, or `null` when the job is already locked. */
  acquire(jobName: string): Promise<(() => Promise<void>) | null>;
}

/** Two-int advisory-lock namespace for this app ("gw" as bytes-ish). */
const LOCK_NAMESPACE = 0x6777_3201;

/** Stable 32-bit hash (FNV-1a) of the job name for the lock key. */
export function jobLockKey(jobName: string): number {
  let hash = 0x811c_9dc5;
  for (let i = 0; i < jobName.length; i++) {
    hash ^= jobName.charCodeAt(i);
    hash = Math.imul(hash, 0x0100_0193);
  }
  return hash | 0; // signed int32 for pg_try_advisory_lock(int, int)
}

/** Structural subset of `pg.Pool` (the pool itself comes from @gw2-tools/db). */
export interface PoolLike {
  connect(): Promise<{
    query<T>(text: string, params: unknown[]): Promise<{ rows: T[] }>;
    release(): void;
  }>;
}

export class PgAdvisoryLock implements LockProvider {
  readonly #pool: PoolLike;

  constructor(pool: PoolLike) {
    this.#pool = pool;
  }

  async acquire(jobName: string): Promise<(() => Promise<void>) | null> {
    const client = await this.#pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1, $2) AS locked",
        [LOCK_NAMESPACE, jobLockKey(jobName)],
      );
      if (!rows[0]?.locked) {
        client.release();
        return null;
      }
    } catch (error) {
      client.release();
      throw error;
    }
    return async () => {
      try {
        await client.query("SELECT pg_advisory_unlock($1, $2)", [
          LOCK_NAMESPACE,
          jobLockKey(jobName),
        ]);
      } finally {
        client.release();
      }
    };
  }
}

export type JobOutcome =
  | {
      status: "success";
      rowsProcessed: number;
      details: Record<string, unknown>;
    }
  | { status: "skipped"; reason: string }
  | { status: "error"; error: string };

/**
 * Run one job with locking and a `job_runs` audit row:
 * `running` on entry, then `success` (rows + details) or `error`
 * (message). A job that loses the lock race records a `skipped` row
 * instead of running. Job failures are reported in the outcome, not
 * thrown, so the scheduler can keep going; infrastructure failures
 * (cannot even write `job_runs`) do throw.
 *
 * On success, `app_state["job:<name>:last_success_at"]` is updated —
 * the staleness signal the web tier / alerting reads.
 */
export async function runJob(
  name: string,
  fn: JobFn,
  ctx: JobContext,
  options: JobOptions,
  lock: LockProvider,
  lockName: string = name,
): Promise<JobOutcome> {
  const startedAt = ctx.now();
  // Jobs that write the same tables share a lockName (all compute
  // jobs use "compute") so differently-named runs cannot race.
  const release = await lock.acquire(lockName);
  if (release === null) {
    await ctx.db.insert(jobRuns).values({
      jobName: name,
      status: "skipped",
      startedAt,
      finishedAt: ctx.now(),
      rowsProcessed: 0,
      details: { reason: "advisory lock held by another run" },
    });
    ctx.log(`job ${name} skipped (already running)`, { job: name });
    return { status: "skipped", reason: "advisory lock held" };
  }

  let runId: number | undefined;
  try {
    const inserted = await ctx.db
      .insert(jobRuns)
      .values({ jobName: name, status: "running", startedAt })
      .returning({ id: jobRuns.id });
    runId = inserted[0]?.id;
    ctx.log(`job ${name} start`, { job: name });
    const result = await fn(ctx, options);
    const finishedAt = ctx.now();
    await setAppState(
      ctx.db,
      `job:${name}:last_success_at`,
      finishedAt.toISOString(),
      finishedAt,
    );
    if (runId !== undefined) {
      await ctx.db
        .update(jobRuns)
        .set({
          status: "success",
          finishedAt,
          rowsProcessed: result.rowsProcessed,
          details: result.details,
        })
        .where(eq(jobRuns.id, runId));
    }
    ctx.log(`job ${name} success`, {
      job: name,
      rowsProcessed: result.rowsProcessed,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
    });
    return {
      status: "success",
      rowsProcessed: result.rowsProcessed,
      details: result.details,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (runId !== undefined) {
      await ctx.db
        .update(jobRuns)
        .set({ status: "error", finishedAt: ctx.now(), error: message })
        .where(eq(jobRuns.id, runId));
    }
    ctx.log(`job ${name} error`, { job: name, errorMessage: message }, "error");
    return { status: "error", error: message };
  } finally {
    await release();
  }
}
