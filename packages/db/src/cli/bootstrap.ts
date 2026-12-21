import { redactConnectionStrings, runBootstrap } from "../bootstrap.js";

// CLI entry (`pnpm --filter @gw2-tools/db bootstrap`) for running the
// bootstrap standalone. Deployed environments do not use this: the
// worker daemon runs runBootstrap() itself at startup. Kept separate
// from ../bootstrap.ts so importing that module (worker bundle) has
// no side effects.
try {
  await runBootstrap();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      component: "bootstrap",
      msg: `bootstrap failed: ${redactConnectionStrings(message)}`,
    }),
  );
  process.exitCode = 1;
}
