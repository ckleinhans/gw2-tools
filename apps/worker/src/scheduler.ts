import type { JobOptions } from "./context.js";
import type { Logger } from "./log.js";

/**
 * In-process interval scheduler (no cron dependency): each job runs on
 * its own timeout chain, scheduled from completion so a slow run can
 * never overlap itself; the Postgres advisory lock additionally guards
 * against other processes. Schedules:
 *
 *   sync-prices        every 1 minute  (full catalog ≈ every 10 min;
 *                      a completed cycle triggers compute-all)
 *   compute-all        hourly safety (price-cycle trigger is primary)
 *   sync-build         hourly, triggers items+recipes on build change
 *   sync-exchange      hourly
 *   sync-items         daily safety (incremental), plus on build change
 *   sync-recipes       daily safety, plus on build change
 *   sync-currencies    daily (wallet currency list/icons)
 *   downsample-history daily
 *   sync-wiki          weekly
 *
 * Initial delays stagger startup so a restart does not fire every job
 * at once; prices/build/exchange start almost immediately because
 * freshness is their point.
 */
export interface ScheduleEntry {
  job: string;
  intervalMs: number;
  initialDelayMs: number;
  options: JobOptions;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const SCHEDULE: readonly ScheduleEntry[] = [
  {
    job: "sync-prices",
    intervalMs: MINUTE,
    initialDelayMs: 5_000,
    options: { triggerComputeOnCycle: true },
  },
  {
    // Safety net if the price-cycle trigger is missed (skipped lock,
    // stalled prices): recompute at most hourly from whatever inputs
    // exist; freshness metadata labels stale inputs provisional.
    job: "compute-all",
    intervalMs: HOUR,
    initialDelayMs: 20 * MINUTE,
    options: {},
  },
  {
    job: "sync-build",
    intervalMs: HOUR,
    initialDelayMs: 0,
    options: { triggerOnChange: true },
  },
  {
    job: "sync-exchange",
    intervalMs: HOUR,
    initialDelayMs: 30_000,
    options: {},
  },
  {
    job: "sync-items",
    intervalMs: DAY,
    initialDelayMs: 2 * MINUTE,
    options: {},
  },
  {
    job: "sync-recipes",
    intervalMs: DAY,
    initialDelayMs: 5 * MINUTE,
    options: {},
  },
  {
    job: "sync-currencies",
    intervalMs: DAY,
    initialDelayMs: 7 * MINUTE,
    options: {},
  },
  {
    job: "downsample-history",
    intervalMs: DAY,
    initialDelayMs: 10 * MINUTE,
    options: {},
  },
  {
    job: "sync-wiki",
    intervalMs: 7 * DAY,
    initialDelayMs: 15 * MINUTE,
    options: {},
  },
];

export type ScheduledRunner = (
  job: string,
  options: JobOptions,
) => Promise<unknown>;

export class Scheduler {
  readonly #entries: readonly ScheduleEntry[];
  readonly #run: ScheduledRunner;
  readonly #log: Logger;
  #timers = new Set<ReturnType<typeof setTimeout>>();
  #inFlight = new Set<Promise<unknown>>();
  #stopped = false;

  constructor(
    run: ScheduledRunner,
    log: Logger,
    entries: readonly ScheduleEntry[] = SCHEDULE,
  ) {
    this.#run = run;
    this.#log = log;
    this.#entries = entries;
  }

  start(): void {
    for (const entry of this.#entries) {
      this.#log(`scheduled ${entry.job}`, {
        job: entry.job,
        intervalMs: entry.intervalMs,
        initialDelayMs: entry.initialDelayMs,
      });
      this.#schedule(entry, entry.initialDelayMs);
    }
  }

  /** Stop scheduling new runs; wait for in-flight jobs to finish. */
  async stop(): Promise<void> {
    this.#stopped = true;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    await Promise.allSettled([...this.#inFlight]);
  }

  #schedule(entry: ScheduleEntry, delayMs: number): void {
    if (this.#stopped) return;
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      const run = (async () => {
        try {
          await this.#run(entry.job, entry.options);
        } catch (error) {
          // Job failures are recorded in job_runs by the runner; an
          // exception here is infrastructure-level. Log and keep the
          // schedule alive.
          this.#log(
            `scheduled ${entry.job} threw`,
            {
              job: entry.job,
              errorMessage:
                error instanceof Error ? error.message : String(error),
            },
            "error",
          );
        } finally {
          this.#schedule(entry, entry.intervalMs);
        }
      })();
      this.#inFlight.add(run);
      void run.finally(() => this.#inFlight.delete(run));
    }, delayMs);
    // Do not keep the process alive solely for a pending schedule;
    // the daemon holds its own keep-alive (see cli.ts).
    timer.unref?.();
    this.#timers.add(timer);
  }
}
