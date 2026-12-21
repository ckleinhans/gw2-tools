import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import {
  applyRoles,
  bootstrapDatabaseUrl,
  redactConnectionStrings,
  runBootstrap,
} from "./bootstrap.js";
import * as schema from "./schema.js";
import { seed, type SeedDb } from "./seed.js";

async function freshClient(): Promise<PGlite> {
  const client = new PGlite({ extensions: { pg_trgm } });
  const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sqlText = readFileSync(join(dir, file), "utf8");
    for (const stmt of sqlText.split("--> statement-breakpoint")) {
      if (stmt.trim()) await client.exec(stmt);
    }
  }
  return client;
}

describe("bootstrap roles (pglite)", () => {
  it("creates least-privilege roles with passwords, idempotently", async () => {
    const client = await freshClient();
    const query = async (sql: string, params?: readonly unknown[]) => {
      const result = await client.query<Record<string, unknown>>(
        sql,
        params ? [...params] : undefined,
      );
      return { rows: result.rows };
    };
    const passwords = { web: "web-pass-'quoted'", worker: "worker-pass" };
    await applyRoles(query, passwords);
    // Second run (every redeploy) must also succeed, incl. password reset.
    await applyRoles(query, passwords);

    const roles = await client.query<{
      rolname: string;
      has_password: boolean;
    }>(
      `SELECT rolname, rolpassword IS NOT NULL AS has_password
         FROM pg_authid WHERE rolname IN ('gw2_web', 'gw2_worker')
        ORDER BY rolname`,
    );
    expect(roles.rows).toEqual([
      { rolname: "gw2_web", has_password: true },
      { rolname: "gw2_worker", has_password: true },
    ]);

    const privileges = await client.query<{
      web_select: boolean;
      web_insert: boolean;
      web_update: boolean;
      web_delete: boolean;
      worker_insert: boolean;
      worker_delete: boolean;
    }>(
      `SELECT has_table_privilege('gw2_web', 'items', 'SELECT') AS web_select,
              has_table_privilege('gw2_web', 'items', 'INSERT') AS web_insert,
              has_table_privilege('gw2_web', 'items', 'UPDATE') AS web_update,
              has_table_privilege('gw2_web', 'items', 'DELETE') AS web_delete,
              has_table_privilege('gw2_worker', 'items', 'INSERT') AS worker_insert,
              has_table_privilege('gw2_worker', 'items', 'DELETE') AS worker_delete`,
    );
    expect(privileges.rows[0]).toEqual({
      web_select: true,
      web_insert: false,
      web_update: false,
      web_delete: false,
      worker_insert: true,
      worker_delete: true,
    });
  });

  it("seed() is idempotent", async () => {
    const client = await freshClient();
    const db = drizzle(client, { schema });
    await seed(db as unknown as SeedDb);
    await seed(db as unknown as SeedDb);
    expect(await db.select().from(schema.currencies)).toHaveLength(8);
    expect(await db.select().from(schema.appState)).toHaveLength(1);
  });
});

describe("redactConnectionStrings", () => {
  it("strips credentials from postgres URLs in error messages", () => {
    expect(
      redactConnectionStrings(
        "connect failed postgresql://gw2:s3cret@db:5432/gw2 timeout",
      ),
    ).toBe("connect failed postgresql://***@db:5432/gw2 timeout");
    expect(redactConnectionStrings("no url here")).toBe("no url here");
  });
});

describe("bootstrap env", () => {
  it("prefers DATABASE_URL_OWNER, falls back to DATABASE_URL", () => {
    expect(
      bootstrapDatabaseUrl({
        DATABASE_URL_OWNER: "postgresql://owner",
        DATABASE_URL: "postgresql://writer",
      }),
    ).toBe("postgresql://owner");
    expect(bootstrapDatabaseUrl({ DATABASE_URL: "postgresql://writer" })).toBe(
      "postgresql://writer",
    );
    expect(bootstrapDatabaseUrl({})).toBeUndefined();
  });

  it("fails fast when role passwords are missing", async () => {
    await expect(
      runBootstrap({ DATABASE_URL_OWNER: "postgresql://owner" }),
    ).rejects.toThrow(/GW2_WEB_PASSWORD and GW2_WORKER_PASSWORD/);
  });
});
