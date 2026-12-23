import type { JobContext } from "../context.js";

/**
 * Shared ingestion plumbing: fetch/write pipelining and progress
 * logging for the bulk sync jobs (items, recipes, prices).
 */

/** Rows per multi-row upsert statement (well under PG's 65,535 params). */
export const UPSERT_BATCH = 1_000;

/** Default progress-log cadence, in rows processed. */
export const PROGRESS_EVERY_ROWS = 5_000;

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value): Settled<T> => ({ ok: true, value }),
    (error: unknown): Settled<T> => ({ ok: false, error }),
  );
}

/**
 * Run `fetchBatch`/`writeBatch` over `batches` in order, starting the
 * fetch for batch i+1 before writing batch i, so DB write time hides
 * under API latency (and vice versa) instead of adding to it.
 *
 * Writes stay strictly sequential and in batch order — transactional
 * semantics per batch are exactly what the caller's `writeBatch`
 * makes them. If a write throws, the already-started next fetch is
 * abandoned (its result is discarded; the requests themselves were
 * already rate-limited) and the write error propagates. A fetch error
 * surfaces when its batch is reached, after earlier batches commit —
 * the same failure point as the old sequential loop.
 */
export async function pipelined<B, F>(
  batches: readonly B[],
  fetchBatch: (batch: B, index: number) => Promise<F>,
  writeBatch: (fetched: F, batch: B, index: number) => Promise<void>,
): Promise<void> {
  let pending: Promise<Settled<F>> | undefined =
    batches.length > 0 ? settle(fetchBatch(batches[0] as B, 0)) : undefined;
  for (let index = 0; index < batches.length; index += 1) {
    const result = await (pending as Promise<Settled<F>>);
    if (!result.ok) {
      throw result.error;
    }
    pending =
      index + 1 < batches.length
        ? settle(fetchBatch(batches[index + 1] as B, index + 1))
        : undefined;
    await writeBatch(result.value, batches[index] as B, index);
  }
}

/**
 * Phase logger for jobs without a row total: `job <name> progress`
 * lines with `phase` and `elapsedMs`, so a long run shows where it
 * is instead of going silent between the runner's start/success
 * lines. Same message/fields convention as ProgressReporter.
 */
export function phaseLogger(ctx: JobContext, job: string) {
  const startedMs = ctx.now().getTime();
  return (phase: string, fields: Record<string, unknown> = {}) =>
    ctx.log(`job ${job} progress`, {
      job,
      phase,
      elapsedMs: Math.max(0, ctx.now().getTime() - startedMs),
      ...fields,
    });
}

/**
 * Periodic structured progress logs for long syncs, so a multi-minute
 * run is observable in `docker compose logs` instead of silent until
 * the runner's success line. Logs at start (via `start()`), when
 * `everyRows` more rows have been processed or 10s have passed since
 * the last log, and once at completion. Fields follow the runner's
 * convention (`job`, `rowsProcessed`, plus `totalRows`, `percent`,
 * `elapsedMs`).
 */
export class ProgressReporter {
  readonly #ctx: JobContext;
  readonly #job: string;
  readonly #totalRows: number;
  readonly #everyRows: number;
  readonly #startedMs: number;
  #processed = 0;
  #nextLogAt: number;
  #lastLogMs: number;

  constructor(
    ctx: JobContext,
    job: string,
    totalRows: number,
    everyRows: number = PROGRESS_EVERY_ROWS,
  ) {
    this.#ctx = ctx;
    this.#job = job;
    this.#totalRows = totalRows;
    this.#everyRows = everyRows;
    this.#startedMs = ctx.now().getTime();
    this.#nextLogAt = everyRows;
    this.#lastLogMs = this.#startedMs;
  }

  /** Log the run's total up front, before the first batch fetch. */
  start(fields: Record<string, unknown> = {}): void {
    this.#log("start", fields);
  }

  /** Log a named phase transition with current row counts. */
  phase(phase: string, fields: Record<string, unknown> = {}): void {
    this.#log(phase, fields);
  }

  /** Record `rows` more processed rows; logs if a threshold crossed. */
  advance(rows: number): void {
    this.#processed += rows;
    const nowMs = this.#ctx.now().getTime();
    if (
      this.#processed >= this.#nextLogAt ||
      nowMs - this.#lastLogMs >= 10_000 ||
      (this.#totalRows > 0 && this.#processed >= this.#totalRows)
    ) {
      this.#log();
      while (this.#nextLogAt <= this.#processed) {
        this.#nextLogAt += this.#everyRows;
      }
    }
  }

  get rowsProcessed(): number {
    return this.#processed;
  }

  #log(phase?: string, fields: Record<string, unknown> = {}): void {
    this.#lastLogMs = this.#ctx.now().getTime();
    this.#ctx.log(`job ${this.#job} progress`, {
      job: this.#job,
      ...(phase ? { phase } : {}),
      rowsProcessed: this.#processed,
      totalRows: this.#totalRows,
      percent:
        this.#totalRows > 0
          ? Math.round((this.#processed / this.#totalRows) * 100)
          : 100,
      elapsedMs: Math.max(0, this.#ctx.now().getTime() - this.#startedMs),
      ...fields,
    });
  }
}
