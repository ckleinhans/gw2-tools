import {
  CACHE,
  handleApi,
  jsonOk,
  parseQuery,
  searchQuerySchema,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness, searchItems } from "@/server/queries";

/** Internal item search for the site UI. Not a public API. */
export async function GET(request: Request): Promise<Response> {
  return handleApi(async () => {
    const params = parseQuery(request, searchQuerySchema);
    const db = getDb();
    if (!db) throw unavailable();
    const [page, freshness] = await Promise.all([
      searchItems(db, {
        q: params.q,
        limit: params.limit,
        offset: params.offset,
        sort: params.sort,
        ...(params.tradable !== undefined
          ? { tradableOnly: params.tradable }
          : {}),
      }),
      getFreshness(db),
    ]);
    return jsonOk({ ...page, freshness }, CACHE.search);
  });
}
