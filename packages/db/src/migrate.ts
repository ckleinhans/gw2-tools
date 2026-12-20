import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Db } from "./client.js";

/**
 * Default migrations folder for running from source (`packages/db/src/`
 * via tsx, migrations at `packages/db/migrations/`). The bundled
 * bootstrap in the runtime image sets `MIGRATIONS_DIR` instead (the
 * Dockerfile points it at `/app/migrate/migrations`), because inside a
 * bundle this module's URL is the bundle's, not the source file's.
 */
export function defaultMigrationsFolder(): string {
  return (
    process.env.MIGRATIONS_DIR ??
    fileURLToPath(new URL("../migrations", import.meta.url))
  );
}

export async function runMigrations(
  db: Db,
  migrationsFolder: string = defaultMigrationsFolder(),
): Promise<void> {
  await migrate(db, { migrationsFolder });
}
