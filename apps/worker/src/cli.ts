import { createDb } from "@gw2-tools/db";
import { Gw2ApiClient } from "@gw2-tools/gw2-api";

import type { JobContext, JobOptions } from "./context.js";
import { createJobs, type JobDefinition } from "./jobs/index.js";
import { PgAdvisoryLock, runJob } from "./runner.js";
import { Scheduler } from "./scheduler.js";
import { WikiSmwClient } from "./wiki/client.js";

/**
 * Worker CLI:
 *   worker                 scheduler daemon (all jobs on their schedules)
 *   worker <job> [--full] [--trigger]
 *                          run one job once and exit
 *   worker list            list jobs
 *   worker --help          usage
 *
 * `--full` applies to sync-items; `--trigger` to sync-build (run
 * sync-items + sync-recipes when the build changed) and sync-prices
 * (run compute-all when a full price cycle completes). Exit codes: 0
 * success/skipped, 1 job error, 2 usage error.
 */

export interface ParsedArgs {
  action: "daemon" | "run" | "list" | "help";
  job?: string;
  options: JobOptions;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const [first, ...rest] = argv;
  if (first === undefined) return { action: "daemon", options: {} };
  if (first === "--help" || first === "-h" || first === "help") {
    return { action: "help", options: {} };
  }
  if (first === "list") return { action: "list", options: {} };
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
    "  worker list                     list jobs",
    "  worker --help                   this help",
    "",
    "Jobs:",
    ...jobs.map((job) => `  ${job.name.padEnd(20)} ${job.description}`),
    "",
    "Flags: --full (sync-items: re-fetch all),",
    "       --trigger (sync-build: items+recipes on change;",
    "                  sync-prices: compute-all on cycle complete)",
    "Environment: DATABASE_URL (required for daemon and job runs)",
  ];
  return lines.join("\n");
}

export async function main(argv: readonly string[]): Promise<number> {
  const log = (message: string) =>
    console.log(`${new Date().toISOString()} ${message}`);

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

  const { db, pool } = createDb();
  const lock = new PgAdvisoryLock(pool);
  const jobs = createJobs(lock);
  const ctx: JobContext = {
    db,
    api: new Gw2ApiClient(),
    wiki: new WikiSmwClient(),
    now: () => new Date(),
    log,
  };
  const runNamed = (name: string, options: JobOptions) => {
    const job = jobs.find((candidate) => candidate.name === name);
    if (!job) throw new Error(`unknown job ${name} (see: worker list)`);
    return runJob(job.name, job.fn, ctx, options, lock, job.lockName);
  };

  try {
    if (parsed.action === "run") {
      const jobName = parsed.job ?? "";
      const outcome = await runNamed(jobName, parsed.options);
      if (outcome.status === "error") {
        console.error(`job ${jobName} failed: ${outcome.error}`);
        return 1;
      }
      return 0;
    }

    // Daemon: scheduler + graceful shutdown. SIGTERM/SIGINT stop new
    // runs and wait for in-flight jobs to finish before exiting.
    log("gw2-tools worker starting (scheduler daemon)");
    const scheduler = new Scheduler(
      (name, options) => runNamed(name, options),
      log,
    );
    scheduler.start();
    const keepAlive = setInterval(() => {}, 60_000);
    await new Promise<void>((resolve) => {
      for (const signal of ["SIGTERM", "SIGINT"] as const) {
        process.once(signal, () => {
          log(`received ${signal}, finishing in-flight jobs`);
          resolve();
        });
      }
    });
    await scheduler.stop();
    clearInterval(keepAlive);
    log("gw2-tools worker stopped");
    return 0;
  } finally {
    await pool.end();
  }
}
