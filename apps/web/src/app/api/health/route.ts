import { CACHE, handleApi, jsonOk } from "@/server/api";
import { getDb } from "@/server/db";
import { errorFields, logEvent } from "@/server/log";
import { getHealth } from "@/server/queries";

/**
 * Health + data freshness. 200 when the database answers (including
 * the empty, pre-ingestion state); 503 when it is not configured or
 * unreachable. Body never contains connection details or errors.
 */
export async function GET(): Promise<Response> {
  return handleApi(async () => {
    const db = getDb();
    if (!db) {
      const health = await getHealth(null);
      return jsonOk(health, CACHE.health, 503);
    }
    try {
      const health = await getHealth(db);
      return jsonOk(health, CACHE.health);
    } catch (error) {
      logEvent("error", "health check failed", errorFields(error));
      const health = await getHealth(null);
      return jsonOk(
        { ...health, database: "error" as const },
        CACHE.health,
        503,
      );
    }
  });
}
