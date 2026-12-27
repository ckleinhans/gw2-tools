import type { JobContext, JobFn, JobOptions } from "../context.js";
import { runJob, type JobOutcome, type LockProvider } from "../runner.js";
import { makeSyncBuild } from "./build.js";
import {
  computeAll,
  computeCosts,
  computeFrontPage,
  computeSalvage,
} from "./compute.js";
import { syncCurrencies } from "./currencies.js";
import { downsampleHistory } from "./downsample.js";
import { syncExchange } from "./exchange.js";
import { syncItems } from "./items.js";
import { makeSyncPrices } from "./prices.js";
import { syncRecipes } from "./recipes.js";
import { syncWiki } from "./wiki.js";

export interface JobDefinition {
  name: string;
  description: string;
  fn: JobFn;
  /**
   * Advisory-lock name; defaults to the job name. Compute jobs share
   * "compute" because they replace the same materialized tables.
   */
  lockName?: string;
}

/**
 * All worker jobs (ingestion + compute), independently runnable via
 * the CLI and wired into the scheduler. Triggered jobs run through
 * the runner so they get their advisory lock + `job_runs` row.
 */
export function createJobs(lock: LockProvider): JobDefinition[] {
  const trigger = (
    name: string,
    ctx: JobContext,
    options: JobOptions,
  ): Promise<JobOutcome> => {
    const job = jobs.find((candidate) => candidate.name === name);
    if (!job) throw new Error(`unknown job ${name}`);
    return runJob(job.name, job.fn, ctx, options, lock, job.lockName);
  };

  const jobs: JobDefinition[] = [
    {
      name: "sync-build",
      description:
        "Check /v2/build; on change, record it and optionally trigger item/recipe sync",
      fn: makeSyncBuild(trigger),
    },
    {
      name: "sync-items",
      description:
        "Mirror /v2/items (incremental; --full re-fetches everything)",
      fn: syncItems,
    },
    {
      name: "sync-recipes",
      description: "Mirror /v2/recipes + ingredients (full sweep)",
      fn: syncRecipes,
    },
    {
      name: "sync-prices",
      description: "Next 1/10 of trading-post prices + hourly history bucket",
      fn: makeSyncPrices(trigger),
    },
    {
      name: "sync-exchange",
      description: "Record gem/gold exchange quotes (both directions)",
      fn: syncExchange,
    },
    {
      name: "sync-currencies",
      description: "Mirror /v2/currencies into the currencies table (by slug)",
      fn: syncCurrencies,
    },
    {
      name: "sync-wiki",
      description:
        "Forge recipes + container contents (gw2treasures primary, wiki fallback), vendor offers + drop yields (wiki)",
      fn: syncWiki,
    },
    {
      name: "compute-costs",
      description: "Solve full catalog -> computed_costs (shallow breakdowns)",
      fn: computeCosts,
      lockName: "compute",
    },
    {
      name: "compute-salvage",
      description:
        "Salvage/container/forge EV profit rankings -> front_page_rankings",
      fn: computeSalvage,
      lockName: "compute",
    },
    {
      name: "compute-front-page",
      description: "Spread/craft/delta rankings -> front_page_rankings",
      fn: computeFrontPage,
      lockName: "compute",
    },
    {
      name: "compute-all",
      description: "All compute scopes from one snapshot (scheduled/triggered)",
      fn: computeAll,
      lockName: "compute",
    },
    {
      name: "downsample-history",
      description:
        "Hourly->daily (>7d), daily->weekly (>1y), prune job_runs (>90d)",
      fn: downsampleHistory,
    },
  ];
  return jobs;
}
