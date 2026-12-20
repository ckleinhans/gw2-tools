import {
  CACHE,
  handleApi,
  itemIdSchema,
  jsonOk,
  notFound,
  parseSegment,
  unavailable,
} from "@/server/api";
import { getDb } from "@/server/db";
import {
  getForgeRecipes,
  getFreshness,
  getItemDetail,
  getItemRecipes,
  getVendorOffers,
} from "@/server/queries";

/**
 * Internal recipes for an item: crafting recipes producing/consuming
 * it, plus wiki-sourced vendor offers and Mystic Forge recipes
 * (GFDL-attributed in the UI). Not a public API.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleApi(async () => {
    const itemId = parseSegment((await params).id, itemIdSchema);
    const db = getDb();
    if (!db) throw unavailable();
    const item = await getItemDetail(db, itemId);
    if (!item) throw notFound("Item not found");
    const [recipes, vendorOffers, forgeRecipes, freshness] =
      await Promise.all([
        getItemRecipes(db, itemId),
        getVendorOffers(db, itemId),
        getForgeRecipes(db, itemId),
        getFreshness(db),
      ]);
    return jsonOk(
      { itemId, recipes, vendorOffers, forgeRecipes, freshness },
      CACHE.item,
    );
  });
}
