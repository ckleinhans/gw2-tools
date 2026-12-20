import {
  CACHE,
  batchQuerySchema,
  handleApi,
  jsonOk,
  parseQuery,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { getItemSummaries } from "@/server/tools-craft";

/**
 * Internal batch item summaries (hydrates shared craft-list URLs).
 * Not a public API. Missing ids are omitted, order is preserved.
 */
export async function GET(request: Request): Promise<Response> {
  return handleApi(async () => {
    const params = parseQuery(request, batchQuerySchema);
    const db = getDb();
    if (!db) throw unavailable();
    const [items, freshness] = await Promise.all([
      getItemSummaries(db, params.ids),
      getFreshness(db),
    ]);
    return jsonOk({ items, freshness }, CACHE.item);
  });
}
