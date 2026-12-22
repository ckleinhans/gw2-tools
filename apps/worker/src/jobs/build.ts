import {
  getAppState,
  setAppState,
  type JobContext,
  type JobFn,
  type JobOptions,
} from "../context.js";
import { phaseLogger } from "./pipeline.js";

export const BUILD_ID_KEY = "gw2_build_id";

/** Runs a named job through the runner (lock + job_runs); returns status. */
export type TriggerJob = (
  name: string,
  ctx: JobContext,
  options: JobOptions,
) => Promise<{ status: string }>;

/**
 * Check `/v2/build` against `app_state.gw2_build_id`. A changed build
 * means game data moved: record the new id and, when
 * `triggerOnChange` is set (the scheduler sets it; CLI via `--trigger`),
 * run sync-items then sync-recipes through the normal runner so each
 * gets its own lock and `job_runs` row. A failed triggered job fails
 * this job too — but the build id is already recorded, and the daily
 * safety syncs cover recovery.
 */
export function makeSyncBuild(trigger: TriggerJob): JobFn {
  return async (ctx, options) => {
    const progress = phaseLogger(ctx, "sync-build");
    const { id: buildId } = await ctx.api.build();
    const previous = await getAppState<number>(ctx.db, BUILD_ID_KEY);
    const changed = previous !== buildId;
    progress("checked", {
      buildId,
      previousBuildId: previous ?? null,
      changed,
    });
    if (changed) {
      await setAppState(ctx.db, BUILD_ID_KEY, buildId, ctx.now());
    }

    const triggered: Record<string, string> = {};
    if (changed && options.triggerOnChange) {
      for (const name of ["sync-items", "sync-recipes"]) {
        progress("triggering", { triggeredJob: name });
        const outcome = await trigger(name, ctx, {});
        triggered[name] = outcome.status;
        if (outcome.status === "error") {
          throw new Error(
            `build ${buildId} recorded, but triggered ${name} failed`,
          );
        }
      }
    }

    return {
      rowsProcessed: changed ? 1 : 0,
      details: {
        buildId,
        previousBuildId: previous ?? null,
        changed,
        triggered,
      },
    };
  };
}
