import {
  CACHE,
  handleApi,
  itemIdSchema,
  itemQuerySchema,
  jsonOk,
  notFound,
  parseQuery,
  parseSegment,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness, getItemDetail } from "@/server/queries";

/**
 * Internal item detail: prices, computed cost + shallow breakdown,
 * and price history. Not a public API.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleApi(async () => {
    const itemId = parseSegment((await params).id, itemIdSchema);
    const { range } = parseQuery(request, itemQuerySchema);
    const db = getDb();
    if (!db) throw unavailable();
    const [item, freshness] = await Promise.all([
      getItemDetail(db, itemId, range),
      getFreshness(db),
    ]);
    if (!item) throw notFound("Item not found");
    return jsonOk({ item, freshness }, CACHE.item);
  });
}
