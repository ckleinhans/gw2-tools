import { describe, expect, it } from "vitest";

import { appState, items } from "@gw2-tools/db";
import { eq } from "drizzle-orm";

import { jobsEnabled, parseArgs, shouldBootstrap } from "./cli.js";
import { createJobs } from "./jobs/index.js";
import { runJob } from "./runner.js";
import {
  bulk,
  fakeApi,
  fakeContext,
  fakeItem,
  freshDb,
  grantingLock,
  seedCurrencies,
} from "./test-utils.js";

describe("cli parseArgs", () => {
  it("parses daemon, run with flags, list, help", () => {
    expect(parseArgs([])).toEqual({ action: "daemon", options: {} });
    expect(parseArgs(["sync-items", "--full"])).toEqual({
      action: "run",
      job: "sync-items",
      options: { full: true },
    });
    expect(parseArgs(["sync-build", "--trigger"])).toEqual({
      action: "run",
      job: "sync-build",
      options: { triggerOnChange: true, triggerComputeOnCycle: true },
    });
    expect(parseArgs(["list"]).action).toBe("list");
    expect(parseArgs(["import-yields", "yields.json", "--dry-run"])).toEqual({
      action: "import-yields",
      file: "yields.json",
      dryRun: true,
      options: {},
    });
    expect(() => parseArgs(["import-yields"])).toThrow(/needs a file/);
    expect(parseArgs(["healthcheck"]).action).toBe("healthcheck");
    expect(parseArgs(["--help"]).action).toBe("help");
    expect(() => parseArgs(["sync-items", "--bogus"])).toThrow(/unknown flag/);
  });
});

describe("daemon startup env", () => {
  it("bootstraps only when owner credentials are configured", () => {
    expect(shouldBootstrap({})).toBe(false);
    expect(shouldBootstrap({ DATABASE_URL_OWNER: "postgresql://x" })).toBe(
      true,
    );
  });

  it("jobs run unless GW2_WORKER_JOBS=off", () => {
    expect(jobsEnabled({})).toBe(true);
    expect(jobsEnabled({ GW2_WORKER_JOBS: "on" })).toBe(true);
    expect(jobsEnabled({ GW2_WORKER_JOBS: "off" })).toBe(false);
  });
});

describe("sync-build", () => {
  it("detects change, records build id, triggers items+recipes", async () => {
    const db = await freshDb();
    await seedCurrencies(db);
    let buildId = 1000;
    const api = fakeApi({
      build: async () => ({ id: buildId }),
      itemIds: async () => [1],
      items: bulk([fakeItem(1)]),
      recipeIds: async () => [],
    });
    const ctx = fakeContext(db, { api });
    const jobs = createJobs(grantingLock);
    const syncBuild = jobs.find((job) => job.name === "sync-build");
    if (!syncBuild) throw new Error("sync-build missing");

    const first = await runJob(
      "sync-build",
      syncBuild.fn,
      ctx,
      { triggerOnChange: true },
      grantingLock,
    );
    expect(first).toMatchObject({ status: "success" });
    if (first.status === "success") {
      expect(first.details).toMatchObject({
        buildId: 1000,
        previousBuildId: null,
        changed: true,
        triggered: { "sync-items": "success", "sync-recipes": "success" },
      });
    }
    expect(await db.select().from(items)).toHaveLength(1);

    // Same build again: no change, no trigger.
    const second = await runJob(
      "sync-build",
      syncBuild.fn,
      ctx,
      { triggerOnChange: true },
      grantingLock,
    );
    if (second.status === "success") {
      expect(second.details).toMatchObject({ changed: false, triggered: {} });
    } else {
      throw new Error("expected success");
    }

    // Without the trigger option a change is only recorded.
    buildId = 1001;
    const third = await runJob(
      "sync-build",
      syncBuild.fn,
      ctx,
      {},
      grantingLock,
    );
    if (third.status === "success") {
      expect(third.details).toMatchObject({ changed: true, triggered: {} });
    } else {
      throw new Error("expected success");
    }
    const state = await db
      .select()
      .from(appState)
      .where(eq(appState.key, "gw2_build_id"));
    expect(state[0]?.value).toBe(1001);
  });
});

describe("job registry", () => {
  it("registers compute jobs under the shared compute lock", () => {
    const jobs = createJobs(grantingLock);
    const compute = jobs.filter((job) => job.name.startsWith("compute-"));
    expect(compute.map((job) => job.name)).toEqual([
      "compute-costs",
      "compute-salvage",
      "compute-front-page",
      "compute-all",
    ]);
    expect(compute.every((job) => job.lockName === "compute")).toBe(true);
  });
});
