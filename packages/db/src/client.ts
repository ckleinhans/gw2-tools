import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export type Db = NodePgDatabase<typeof schema>;

export interface CreateDbOptions {
  /** Max pool connections (pg default 10). */
  poolMax?: number;
  /**
   * Session-level read-only: every transaction in the pool is
   * `default_transaction_read_only=on`, so writes fail even if the
   * credentials could write. The web tier sets this; deployed
   * environments should additionally use the `gw2_web` SELECT-only
   * role (sql/roles.sql) via a dedicated connection string.
   */
  readOnly?: boolean;
  /** Per-statement timeout; guards the public tier against runaway queries. */
  statementTimeoutMs?: number;
}

/**
 * Driver choice: node-postgres (`pg`) — the mature, first-class Drizzle
 * driver with real connection pooling; the worker needs pooling and
 * advisory locks, and there is no serverless/edge runtime to optimize for.
 */
export function createDb(
  connectionString = process.env.DATABASE_URL,
  options: CreateDbOptions = {},
): {
  db: Db;
  pool: pg.Pool;
} {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const sessionSettings: string[] = [];
  if (options.readOnly) {
    sessionSettings.push("-c default_transaction_read_only=on");
  }
  if (options.statementTimeoutMs !== undefined) {
    if (
      !Number.isSafeInteger(options.statementTimeoutMs) ||
      options.statementTimeoutMs <= 0
    ) {
      throw new RangeError(
        `statementTimeoutMs must be a positive integer: ${options.statementTimeoutMs}`,
      );
    }
    sessionSettings.push(`-c statement_timeout=${options.statementTimeoutMs}`);
  }
  const pool = new pg.Pool({
    connectionString,
    ...(options.poolMax !== undefined ? { max: options.poolMax } : {}),
    ...(sessionSettings.length > 0
      ? { options: sessionSettings.join(" ") }
      : {}),
  });
  return { db: drizzle(pool, { schema }), pool };
}
