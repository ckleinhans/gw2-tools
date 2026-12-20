import { CACHE, handleApi, jsonOk } from "@/server/api";
import { getDb } from "@/server/db";
import { errorFields, logEvent } from "@/server/log";
import { getHealth } from "@/server/queries";

/**
 * Health + data freshness + per-job staleness (README.md).
 *
 * Default: 200 when the database answers (including the empty,
 * pre-ingestion state and the degraded-but-serving state where a
 * scheduled job is stale); 503 when the database is not configured or
 * unreachable. This is the Docker/compose healthcheck contract: a
 * stale job must not flap the web container.
 *
 * `?strict=1`: additionally 503 when status is not "ok" or any
 * scheduled job is stale — the heartbeat monitor HTTP monitor contract,
 * where staleness should alert. Body never contains connection
 * details or errors.
 */
export async function GET(request: Request): Promise<Response> {
  const strict = new URL(request.url).searchParams.get("strict") === "1";
  return handleApi(async () => {
    const db = getDb();
    if (!db) {
      const health = await getHealth(null);
      return jsonOk(health, CACHE.health, 503);
    }
    try {
      const health = await getHealth(db);
      const unhealthy = health.status !== "ok" || health.degraded;
      return jsonOk(health, CACHE.health, strict && unhealthy ? 503 : 200);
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
