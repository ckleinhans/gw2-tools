import { createDb } from "./client.js";
import { appState, currencies } from "./schema.js";

/** Idempotent seed: safe to run repeatedly. */
const { db, pool } = createDb();
try {
  await db
    .insert(currencies)
    .values([
      { id: "coin", name: "Coin" },
      { id: "karma", name: "Karma" },
      { id: "laurel", name: "Laurel" },
      { id: "gem", name: "Gem" },
      { id: "spirit-shard", name: "Spirit Shard" },
      { id: "fractal-relic", name: "Fractal Relic" },
      { id: "wvw-skirmish-ticket", name: "WvW Skirmish Claim Ticket" },
      { id: "provisioner-token", name: "Provisioner Token" },
    ])
    .onConflictDoNothing();
  await db
    .insert(appState)
    // gw2_build_id intentionally absent until first ingestion sets it;
    // app_state.value is NOT NULL jsonb, absence means "unknown".
    .values([{ key: "schema_version", value: 1 }])
    .onConflictDoNothing();
  console.log("seed applied");
} finally {
  await pool.end();
}
