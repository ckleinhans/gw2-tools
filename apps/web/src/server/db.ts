import { createDb, type Db } from "@gw2-tools/db";

/**
 * Web-tier database access. Read-only by construction:
 *
 * - `DATABASE_URL_READONLY` (the `gw2_web` SELECT-only role, see
 *   packages/db/sql/roles.sql) wins over `DATABASE_URL` when set, so
 *   deployed environments never hand the public tier writer credentials.
 * - The pool additionally sets `default_transaction_read_only=on`, so
 *   writes fail at the session level even with writer credentials
 *   (local compose convenience).
 * - A statement timeout bounds every query this tier can issue.
 *
 * Returns null when no connection string is configured: pages render
 * their empty state and API routes report unavailable instead of
 * crashing, so the site works before ingestion (and before the
 * database is even provisioned).
 */

let cached: Db | null | undefined;

export function getDb(): Db | null {
  if (cached !== undefined) return cached;
  const url = process.env.DATABASE_URL_READONLY ?? process.env.DATABASE_URL;
  if (!url) {
    cached = null;
    return cached;
  }
  cached = createDb(url, {
    poolMax: 10,
    readOnly: true,
    statementTimeoutMs: 5_000,
  }).db;
  return cached;
}

/** Test hook: forget the cached pool (route tests inject their own DB). */
export function resetDbCache(): void {
  cached = undefined;
}
