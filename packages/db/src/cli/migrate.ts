import { createDb } from "../client.js";
import { runMigrations } from "../migrate.js";

// CLI entry (`pnpm --filter @gw2-tools/db migrate`). Kept separate from
// ../migrate.ts: inside the bundled bootstrap every module shares one
// import.meta.url, so a main-guard there would also fire in the bundle.
const { db, pool } = createDb();
try {
  await runMigrations(db);
  console.log("migrations applied");
} finally {
  await pool.end();
}
