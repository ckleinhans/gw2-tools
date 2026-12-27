import { describe, expect, it } from "vitest";

import { Scheduler, SCHEDULE } from "./scheduler.js";

describe("scheduler", () => {
  it("has the documented schedules", () => {
    const byJob = new Map(SCHEDULE.map((entry) => [entry.job, entry]));
    expect(byJob.get("sync-prices")?.intervalMs).toBe(60_000);
    expect(byJob.get("sync-prices")?.options.triggerComputeOnCycle).toBe(true);
    expect(byJob.get("compute-all")?.intervalMs).toBe(3_600_000);
    expect(byJob.get("sync-build")?.intervalMs).toBe(3_600_000);
    expect(byJob.get("sync-build")?.options.triggerOnChange).toBe(true);
    expect(byJob.get("sync-exchange")?.intervalMs).toBe(3_600_000);
    expect(byJob.get("sync-items")?.intervalMs).toBe(86_400_000);
    expect(byJob.get("sync-recipes")?.intervalMs).toBe(86_400_000);
    expect(byJob.get("sync-currencies")?.intervalMs).toBe(86_400_000);
    expect(byJob.get("downsample-history")?.intervalMs).toBe(86_400_000);
    expect(byJob.get("sync-wiki")?.intervalMs).toBe(7 * 86_400_000);
  });

  it("runs jobs repeatedly and stops cleanly", async () => {
    let runs = 0;
    const scheduler = new Scheduler(
      async () => {
        runs++;
      },
      () => {},
      [{ job: "sync-prices", intervalMs: 10, initialDelayMs: 0, options: {} }],
    );
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 55));
    await scheduler.stop();
    const stoppedAt = runs;
    expect(stoppedAt).toBeGreaterThanOrEqual(3);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runs).toBe(stoppedAt);
  });
});
