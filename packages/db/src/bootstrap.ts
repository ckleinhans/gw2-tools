import { createDb } from "./client.js";
import { runMigrations } from "./migrate.js";
import { seed } from "./seed.js";

/**
 * Database bootstrap for deployed environments, run by the worker
 * daemon at startup before the scheduler starts (there is no separate
 * one-shot migrate service). Runs, in order, as the database owner
 * (`DATABASE_URL_OWNER`, falling back to `DATABASE_URL` for the
 * standalone CLI):
 *
 *   1. Drizzle migrations (schema + extensions).
 *   2. Idempotent seed (currencies, schema_version).
 *   3. Least-privilege roles: `gw2_web` (SELECT only, web tier) and
 *      `gw2_worker` (SELECT/INSERT/UPDATE/DELETE + sequences, worker),
 *      with passwords from `GW2_WEB_PASSWORD` / `GW2_WORKER_PASSWORD`.
 *
 * Every step is idempotent, so it runs on every worker start: a
 * redeploy applies new migrations and re-asserts grants/passwords
 * (rotating a role password is: change it in the stack `.env`, restart
 * the stack). The worker fails fast if bootstrap fails, and the web
 * tier only starts once the worker is healthy (bootstrap done +
 * scheduler up), so nothing serves against an unmigrated schema or
 * with credentials that do not exist yet. Tradeoff, accepted: the
 * worker container holds the owner credentials in its environment,
 * though its jobs connect as the least-privilege `gw2_worker` role.
 *
 * `sql/roles.sql` is the same grant set as a standalone script for
 * manual/operator use; keep the two in sync.
 */

export interface QueryResult {
  rows: Record<string, unknown>[];
}

export type QueryFn = (
  sql: string,
  params?: readonly unknown[],
) => Promise<QueryResult>;

export interface RolePasswords {
  web: string;
  worker: string;
}

const ROLES = [
  { name: "gw2_web", passwordKey: "web" },
  { name: "gw2_worker", passwordKey: "worker" },
] as const;

/**
 * Create/repair the least-privilege roles and grants. Passwords are
 * never interpolated into SQL text by this process: the statement is
 * built server-side with `format(%I/%L)` from bound parameters, then
 * executed. Role names are compile-time constants.
 */
export async function applyRoles(
  query: QueryFn,
  passwords: RolePasswords,
): Promise<void> {
  for (const role of ROLES) {
    await query(
      `DO $$ BEGIN
         IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role.name}') THEN
           CREATE ROLE ${role.name} LOGIN;
         END IF;
       END $$`,
    );
    const built = await query(
      `SELECT format(
         'ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE '
         || 'NOREPLICATION PASSWORD %L',
         $1::text, $2::text
       ) AS stmt`,
      [role.name, passwords[role.passwordKey]],
    );
    const stmt = built.rows[0]?.stmt;
    if (typeof stmt !== "string") {
      throw new Error(`failed to build ALTER ROLE for ${role.name}`);
    }
    await query(stmt);
  }

  // CONNECT on the current database (name is dynamic: compose may set
  // POSTGRES_DB), and take the default PUBLIC connect/temp rights away
  // so only the owner and the two app roles can reach this database.
  const connect = await query(
    `SELECT format('GRANT CONNECT ON DATABASE %I TO gw2_web, gw2_worker',
                   current_database()) AS grant_stmt,
            format('REVOKE ALL ON DATABASE %I FROM PUBLIC',
                   current_database()) AS revoke_stmt`,
  );
  for (const key of ["grant_stmt", "revoke_stmt"] as const) {
    const stmt = connect.rows[0]?.[key];
    if (typeof stmt !== "string") {
      throw new Error("failed to build database grant statements");
    }
    await query(stmt);
  }

  const statements = [
    "REVOKE CREATE ON SCHEMA public FROM PUBLIC",
    "GRANT USAGE ON SCHEMA public TO gw2_web, gw2_worker",
    // Web tier: read-only. Default privileges cover tables future
    // migrations create (migrations run as this same owner role).
    "GRANT SELECT ON ALL TABLES IN SCHEMA public TO gw2_web",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO gw2_web",
    // Worker: the only writer.
    "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gw2_worker",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gw2_worker",
    "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO gw2_worker",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO gw2_worker",
  ];
  for (const statement of statements) {
    await query(statement);
  }
}

function log(level: "info" | "error", msg: string): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component: "bootstrap",
    msg,
  });
  if (level === "error") console.error(line);
  else console.log(line);
}

/** Strip any connection-string credentials from an error message. */
export function redactConnectionStrings(message: string): string {
  return message.replace(/\b(postgres(?:ql)?):\/\/[^@\s/]+@/gi, "$1://***@");
}

/** Owner connection string for bootstrap, if configured. */
export function bootstrapDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return env.DATABASE_URL_OWNER ?? env.DATABASE_URL;
}

export async function runBootstrap(
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const webPassword = env.GW2_WEB_PASSWORD;
  const workerPassword = env.GW2_WORKER_PASSWORD;
  if (!webPassword || !workerPassword) {
    throw new Error(
      "GW2_WEB_PASSWORD and GW2_WORKER_PASSWORD must both be set " +
        "(least-privilege role passwords; see .env.example)",
    );
  }
  const { db, pool } = createDb(bootstrapDatabaseUrl(env));
  try {
    log("info", "applying migrations");
    await runMigrations(db);
    log("info", "seeding");
    await seed(db);
    log("info", "applying least-privilege roles");
    await applyRoles(
      async (sql, params) => pool.query(sql, params ? [...params] : undefined),
      { web: webPassword, worker: workerPassword },
    );
    log("info", "bootstrap complete");
  } finally {
    await pool.end();
  }
}
