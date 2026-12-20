/**
 * Worker entrypoint. See cli.ts for usage; ingestion jobs live in
 * src/jobs/, schedules in src/scheduler.ts, runbook in
 * README.md.
 */
import { main } from "./cli.js";
import { errorFields, logEvent } from "./log.js";

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  logEvent("error", "worker failed", errorFields(error));
  process.exitCode = 1;
}
