import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export type Db = NodePgDatabase<typeof schema>;

/**
 * Driver choice: node-postgres (`pg`) — the mature, first-class Drizzle
 * driver with real connection pooling; the worker needs pooling and
 * advisory locks, and there is no serverless/edge runtime to optimize for.
 */
export function createDb(connectionString = process.env.DATABASE_URL): {
  db: Db;
  pool: pg.Pool;
} {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString });
  return { db: drizzle(pool, { schema }), pool };
}
