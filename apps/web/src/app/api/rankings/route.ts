import {
  CACHE,
  handleApi,
  jsonOk,
  parseQuery,
  rankingsQuerySchema,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness, getRankings } from "@/server/queries";

/** Internal front-page rankings for the site UI. Not a public API. */
export async function GET(request: Request): Promise<Response> {
  return handleApi(async () => {
    const params = parseQuery(request, rankingsQuerySchema);
    const db = getDb();
    if (!db) throw unavailable();
    const [categories, freshness] = await Promise.all([
      getRankings(db, {
        ...(params.category ? { category: params.category } : {}),
        limit: params.limit,
      }),
      getFreshness(db),
    ]);
    return jsonOk({ categories, freshness }, CACHE.rankings);
  });
}
