import { createDb } from "../client.js";
import { seed } from "../seed.js";

// CLI entry (`pnpm --filter @gw2-tools/db seed`). Kept separate from
// ../seed.ts: inside the bundled bootstrap every module shares one
// import.meta.url, so a main-guard there would also fire in the bundle.
const { db, pool } = createDb();
try {
  await seed(db);
  console.log("seed applied");
} finally {
  await pool.end();
}
