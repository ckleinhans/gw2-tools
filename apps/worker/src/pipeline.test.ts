import { describe, expect, it } from "vitest";

import type { JobContext } from "./context.js";
import { pipelined, ProgressReporter } from "./jobs/pipeline.js";
import { fakeContext } from "./test-utils.js";

describe("pipelined", () => {
  it("starts fetching the next batch while writing the current one", async () => {
    const events: string[] = [];
    let releaseWrite: (() => void) | undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    const run = pipelined(
      [1, 2, 3],
      async (batch) => {
        events.push(`fetch:${batch}`);
        return batch * 10;
      },
      async (fetched, batch) => {
        events.push(`write:${batch}=${fetched}`);
        if (batch === 1) await writeGate;
      },
    );

    // Fetch 2 must start before write 1 is released.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events).toEqual(["fetch:1", "fetch:2", "write:1=10"]);

    releaseWrite?.();
    await run;
    expect(events).toEqual([
      "fetch:1",
      "fetch:2",
      "write:1=10",
      "fetch:3",
      "write:2=20",
      "write:3=30",
    ]);
  });

  it("propagates a fetch error after earlier batches commit", async () => {
    const written: number[] = [];
    await expect(
      pipelined(
        [1, 2, 3],
        async (batch) => {
          if (batch === 2) throw new Error("api down");
          return batch;
        },
        async (fetched) => {
          written.push(fetched);
        },
      ),
    ).rejects.toThrow("api down");
    expect(written).toEqual([1]);
  });

  it("propagates a write error and abandons the in-flight fetch", async () => {
    const fetched: number[] = [];
    await expect(
      pipelined(
        [1, 2],
        async (batch) => {
          fetched.push(batch);
          if (batch === 2) throw new Error("late fetch failure");
          return batch;
        },
        async () => {
          throw new Error("db down");
        },
      ),
    ).rejects.toThrow("db down");
    // The abandoned fetch's rejection is swallowed by the pipeline,
    // not surfaced as an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetched).toEqual([1, 2]);
  });

  it("does nothing for zero batches", async () => {
    let calls = 0;
    await pipelined(
      [] as number[],
      async () => {
        calls += 1;
        return 0;
      },
      async () => {
        calls += 1;
      },
    );
    expect(calls).toBe(0);
  });
});

describe("ProgressReporter", () => {
  it("logs every N rows and at completion, with elapsed time", () => {
    const logs: {
      message: string;
      fields?: Record<string, unknown> | undefined;
    }[] = [];
    let nowMs = 1_000;
    const ctx: JobContext = fakeContext({} as JobContext["db"], {
      now: () => new Date(nowMs),
      log: (message, fields) => logs.push({ message, fields }),
    });

    const progress = new ProgressReporter(ctx, "sync-items", 12_000, 5_000);
    progress.advance(4_000);
    expect(logs).toHaveLength(0);

    nowMs += 2_500;
    progress.advance(4_000); // 8,000: crossed 5,000
    expect(logs).toHaveLength(1);
    expect(logs[0]?.message).toBe("job sync-items progress");
    expect(logs[0]?.fields).toEqual({
      job: "sync-items",
      rowsProcessed: 8_000,
      totalRows: 12_000,
      percent: 67,
      elapsedMs: 2_500,
    });

    progress.advance(4_000); // 12,000: completion
    expect(logs).toHaveLength(2);
    expect(logs[1]?.fields).toMatchObject({
      rowsProcessed: 12_000,
      percent: 100,
    });
    expect(progress.rowsProcessed).toBe(12_000);
  });
});
