import {
  CACHE,
  craftBodySchema,
  handleApi,
  jsonOk,
  parseBody,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { solveCraftList } from "@/server/tools-craft";

/**
 * Internal craft-list solving for the site UI. Not a public API.
 *
 * POST because the list is user-chosen state (never in a URL on the
 * wire to third parties, never logged here) and solving runs against
 * current prices over a bounded catalog closure — see
 * server/tools-craft.ts for the client-vs-server decision and bounds.
 * Response is no-store; nothing is persisted server-side.
 */
export async function POST(request: Request): Promise<Response> {
  return handleApi(async () => {
    const body = await parseBody(request, craftBodySchema);
    const db = getDb();
    if (!db) throw unavailable();
    // Merge duplicate item ids so the solver sees one target per item.
    const merged = new Map<number, number>();
    for (const item of body.items) {
      merged.set(item.itemId, (merged.get(item.itemId) ?? 0) + item.quantity);
    }
    const targets = [...merged.entries()].map(([itemId, quantity]) => ({
      itemId,
      quantity: Math.min(quantity, 10_000),
    }));
    const [result, freshness] = await Promise.all([
      solveCraftList(db, targets, body.priceMode),
      getFreshness(db),
    ]);
    return jsonOk({ result, freshness }, CACHE.craft);
  });
}
