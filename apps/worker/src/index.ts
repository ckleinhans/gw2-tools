/**
 * Worker entrypoint. See cli.ts for usage; ingestion jobs live in
 * src/jobs/, schedules in src/scheduler.ts, runbook in
 * README.md.
 */
import { main } from "./cli.js";

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(
    `worker failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
