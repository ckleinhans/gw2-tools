import { readFile } from "node:fs/promises";

import { createDb } from "@gw2-tools/db";
import { runBootstrap } from "@gw2-tools/db/bootstrap";
import { Gw2ApiClient } from "@gw2-tools/gw2-api";
import { createTreasuresClientFromEnv } from "@gw2-tools/gw2-api/treasures";

import { setAppState, type JobContext, type JobOptions } from "./context.js";
import {
  clearWorkerReady,
  isWorkerReady,
  markWorkerReady,
  readWorkerHealth,
  startHeartbeat,
} from "./health.js";
import { createJobs, type JobDefinition } from "./jobs/index.js";
import { errorFields, logEvent, type Logger } from "./log.js";
import { PgAdvisoryLock, runJob } from "./runner.js";
import { Scheduler } from "./scheduler.js";
import { WikiSmwClient } from "./wiki/client.js";
import { importCuratedYields, parseCuratedYieldFile } from "./yields/import.js";

/**
 * Worker CLI:
 *   worker                 scheduler daemon (all jobs on their schedules).
 *                          When DATABASE_URL_OWNER is set (deployed
 *                          compose stacks), the daemon first runs the
 *                          database bootstrap — migrations, seed,
 *                          least-privilege roles — as the owner and
 *                          fails fast if it errors; only then does the
 *                          scheduler start and the healthcheck pass
 *                          (the web tier depends on that).
 *   worker <job> [--full] [--trigger]
 *                          run one job once and exit
 *   worker import-yields <file> [--dry-run]
 *                          import an operator-supplied curated yield
 *                          file (JSON/CSV); replaces that source's rows
 *   worker healthcheck     exit 0 while price ingestion is fresh
 *                          (compose healthcheck; see src/health.ts)
 *   worker list            list jobs
 *   worker --help          usage
 *
 * `--full` applies to sync-items; `--trigger` to sync-build (run
 * sync-items + sync-recipes when the build changed) and sync-prices
 * (run compute-all when a full price cycle completes). Exit codes: 0
 * success/skipped/healthy, 1 job error/unhealthy, 2 usage error.
 * Daemon/job output is structured JSON (src/log.ts); help/list/usage
 * errors stay plain text for humans at a terminal.
 */

export interface ParsedArgs {
  action: "daemon" | "run" | "list" | "help" | "healthcheck" | "import-yields";
  job?: string;
  /** Curated yield file path (import-yields only). */
  file?: string;
  dryRun?: boolean;
  options: JobOptions;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const [first, ...rest] = argv;
  if (first === undefined) return { action: "daemon", options: {} };
  if (first === "--help" || first === "-h" || first === "help") {
    return { action: "help", options: {} };
  }
  if (first === "list") return { action: "list", options: {} };
  if (first === "healthcheck") return { action: "healthcheck", options: {} };
  if (first === "import-yields") {
    const [file, ...flags] = rest;
    if (!file) throw new Error("import-yields needs a file path (see --help)");
    let dryRun = false;
    for (const flag of flags) {
      if (flag === "--dry-run") dryRun = true;
      else throw new Error(`unknown flag ${flag} (see --help)`);
    }
    return { action: "import-yields", file, dryRun, options: {} };
  }
  const options: JobOptions = {};
  for (const flag of rest) {
    if (flag === "--full") options.full = true;
    else if (flag === "--trigger") {
      options.triggerOnChange = true;
      options.triggerComputeOnCycle = true;
    } else throw new Error(`unknown flag ${flag} (see --help)`);
  }
  return { action: "run", job: first, options };
}

export function usage(jobs: readonly JobDefinition[]): string {
  const lines = [
    "Usage:",
    "  worker                          run the scheduler daemon",
    "  worker <job> [--full] [--trigger]",
    "                                  run one job once",
    "  worker import-yields <file> [--dry-run]",
    "                                  import curated yields (JSON/CSV)",
    "  worker healthcheck              exit 0 while prices are fresh",
    "  worker list                     list jobs",
    "  worker --help                   this help",
    "",
    "Jobs:",
    ...jobs.map((job) => `  ${job.name.padEnd(20)} ${job.description}`),
    "",
    "Flags: --full (sync-items: re-fetch all),",
    "       --trigger (sync-build: items+recipes on change;",
    "                  sync-prices: compute-all on cycle complete)",
    "Environment: DATABASE_URL (required for daemon, job runs, healthcheck);",
    "             DATABASE_URL_OWNER + GW2_WEB_PASSWORD + GW2_WORKER_PASSWORD",
    "               (daemon: run migrations/seed/roles before scheduling);",
    "             GW2_WORKER_JOBS=off (daemon: bootstrap + idle, no jobs);",
    "             HEARTBEAT_PUSH_URL (optional daemon heartbeat)",
  ];
  return lines.join("\n");
}

/** Daemon runs the DB bootstrap first when owner credentials are set. */
export function shouldBootstrap(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.DATABASE_URL_OWNER);
}

/** GW2_WORKER_JOBS=off: bootstrap + idle (CI smoke, maintenance). */
export function jobsEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.GW2_WORKER_JOBS !== "off";
}

export async function main(argv: readonly string[]): Promise<number> {
  const log: Logger = (message, fields, level = "info") =>
    logEvent(level, message, fields);

  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  // Job definitions need a lock for sync-build's trigger wiring, but
  // help/list must work without a database.
  if (parsed.action === "help" || parsed.action === "list") {
    const jobs = createJobs({
      acquire: async () => null,
    });
    console.log(usage(jobs));
    return 0;
  }

  if (parsed.action === "run") {
    const known = createJobs({ acquire: async () => null });
    if (!known.some((job) => job.name === parsed.job)) {
      console.error(`unknown job ${parsed.job}\n\n${usage(known)}`);
      return 2;
    }
  }

  if (parsed.action === "import-yields") {
    const file = parsed.file ?? "";
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      console.error(
        `cannot read yield file ${file}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 2;
    }
    let curated;
    try {
      curated = parseCuratedYieldFile(text, file);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
    const { db, pool } = createDb();
    try {
      const result = await importCuratedYields(db, curated, {
        dryRun: parsed.dryRun ?? false,
      });
      console.log(JSON.stringify(result));
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 1;
    } finally {
      await pool.end();
    }
  }

  if (parsed.action === "daemon") {
    // Readiness marker first: a stale marker from a previous life of
    // this container must not let the healthcheck (and with it the
    // web tier) pass before this start's bootstrap completes.
    clearWorkerReady();
    if (shouldBootstrap()) {
      log("running database bootstrap (migrations, seed, roles)");
      // Fail fast: a migration/role failure exits the daemon (compose
      // restarts it) instead of scheduling jobs against a bad schema.
      await runBootstrap();
    } else {
      log(
        "DATABASE_URL_OWNER unset: skipping database bootstrap " +
          "(assuming migrations were run externally)",
        {},
        "warn",
      );
    }
  }

  const { db, pool } = createDb();
  const lock = new PgAdvisoryLock(pool);
  const jobs = createJobs(lock);
  const ctx: JobContext = {
    db,
    api: new Gw2ApiClient(),
    wiki: new WikiSmwClient(),
    treasures: createTreasuresClientFromEnv(),
    now: () => new Date(),
    log,
  };
  const runNamed = (name: string, options: JobOptions) => {
    const job = jobs.find((candidate) => candidate.name === name);
    if (!job) throw new Error(`unknown job ${name} (see: worker list)`);
    return runJob(job.name, job.fn, ctx, options, lock, job.lockName);
  };

  try {
    if (parsed.action === "healthcheck") {
      if (!isWorkerReady()) {
        log(
          "worker unhealthy",
          { healthy: false, reason: "not-ready" },
          "error",
        );
        return 1;
      }
      try {
        const health = await readWorkerHealth(db, new Date());
        log(
          health.healthy ? "worker healthy" : "worker unhealthy",
          { ...health },
          health.healthy ? "info" : "error",
        );
        return health.healthy ? 0 : 1;
      } catch (error) {
        log("worker healthcheck failed", errorFields(error), "error");
        return 1;
      }
    }

    if (parsed.action === "run") {
      const jobName = parsed.job ?? "";
      const outcome = await runNamed(jobName, parsed.options);
      if (outcome.status === "error") {
        log(
          `job ${jobName} failed`,
          { job: jobName, errorMessage: outcome.error },
          "error",
        );
        return 1;
      }
      return 0;
    }

    // Daemon: scheduler + graceful shutdown. SIGTERM/SIGINT stop new
    // runs and wait for in-flight jobs to finish before exiting.
    log("gw2-tools worker starting (scheduler daemon)");
    const startedAt = new Date();
    await setAppState(
      db,
      "worker:started_at",
      startedAt.toISOString(),
      startedAt,
    );
    const enabled = jobsEnabled();
    const stopHeartbeat = enabled ? startHeartbeat(db) : () => {};
    const scheduler = new Scheduler(
      (name, options) => runNamed(name, options),
      log,
    );
    if (enabled) {
      scheduler.start();
    } else {
      log("GW2_WORKER_JOBS=off: scheduler and heartbeat disabled", {}, "warn");
    }
    // Bootstrap done and scheduler up: the healthcheck may pass now,
    // which is what lets the web tier start.
    markWorkerReady();
    const keepAlive = setInterval(() => {}, 60_000);
    await new Promise<void>((resolve) => {
      for (const signal of ["SIGTERM", "SIGINT"] as const) {
        process.once(signal, () => {
          log(`received ${signal}, finishing in-flight jobs`);
          resolve();
        });
      }
    });
    clearWorkerReady();
    await scheduler.stop();
    stopHeartbeat();
    clearInterval(keepAlive);
    log("gw2-tools worker stopped");
    return 0;
  } finally {
    await pool.end();
  }
}
