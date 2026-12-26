import {
  CACHE,
  TOOL_NAMES,
  bagsQuerySchema,
  craftEverythingQuerySchema,
  deltaQuerySchema,
  forgeQuerySchema,
  handleApi,
  jsonOk,
  notFound,
  parseQuery,
  recipesQuerySchema,
  salvageQuerySchema,
  spreadQuerySchema,
  unavailable,
  type ToolName,
} from "@/server/api";
import { getDb } from "@/server/db";
import { getFreshness } from "@/server/queries";
import { PAGE_SIZE } from "@/lib/tool-params";
import {
  getExchange,
  listContainers,
  listForge,
  listSalvage,
} from "@/server/tools-ev";
import {
  getCraftEverything,
  listDelta,
  listRecipes,
  listSpread,
} from "@/server/tools-market";
import type { Db } from "@gw2-tools/db";

/**
 * Internal tool-table data for the site UI. Not a public API: no CORS,
 * noindex, shapes follow the pages and may change with them. Query
 * params mirror the page URLs and are Zod-validated per tool.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ tool: string }> },
): Promise<Response> {
  return handleApi(async () => {
    const { tool } = await context.params;
    if (!(TOOL_NAMES as readonly string[]).includes(tool)) {
      throw notFound("Unknown tool");
    }
    const db = getDb();
    if (!db) throw unavailable();
    const [data, freshness] = await Promise.all([
      toolData(db, tool as ToolName, request),
      getFreshness(db),
    ]);
    return jsonOk({ tool, data, freshness }, CACHE.tools);
  });
}

async function toolData(
  db: Db,
  tool: ToolName,
  request: Request,
): Promise<unknown> {
  switch (tool) {
    case "recipes": {
      const params = parseQuery(request, recipesQuerySchema);
      return listRecipes(db, {
        q: params.q,
        ...(params.discipline ? { discipline: params.discipline } : {}),
        ...(params.minRating !== undefined
          ? { minRating: params.minRating }
          : {}),
        ...(params.maxRating !== undefined
          ? { maxRating: params.maxRating }
          : {}),
        profitableOnly: params.profitable,
        cheapestOnly: params.cheapest,
        ...(params.minSupply !== undefined
          ? { minSupply: params.minSupply }
          : {}),
        ...(params.minDemand !== undefined
          ? { minDemand: params.minDemand }
          : {}),
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "spread": {
      const params = parseQuery(request, spreadQuerySchema);
      return listSpread(db, {
        q: params.q,
        profitableOnly: params.profitable,
        ...(params.minProfit !== undefined
          ? { minProfit: params.minProfit }
          : {}),
        ...(params.minRoi !== undefined ? { minRoi: params.minRoi / 100 } : {}),
        ...(params.minDemand !== undefined
          ? { minDemand: params.minDemand }
          : {}),
        ...(params.minSupply !== undefined
          ? { minSupply: params.minSupply }
          : {}),
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "delta": {
      const params = parseQuery(request, deltaQuerySchema);
      return listDelta(db, {
        q: params.q,
        window: params.window,
        direction: params.direction,
        ...(params.minPercent !== undefined
          ? { minPercent: params.minPercent }
          : {}),
        ...(params.minReference !== undefined
          ? { minReferencePrice: params.minReference }
          : {}),
        ...(params.minQuantity !== undefined
          ? { minSellQuantity: params.minQuantity }
          : {}),
        ...(params.minDemand !== undefined
          ? { minBuyQuantity: params.minDemand }
          : {}),
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "bags": {
      const params = parseQuery(request, bagsQuerySchema);
      return listContainers(db, {
        q: params.q,
        profitableOnly: params.profitable,
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "salvage": {
      const params = parseQuery(request, salvageQuerySchema);
      return listSalvage(db, {
        q: params.q,
        ...(params.rarity ? { rarity: params.rarity } : {}),
        profitableOnly: params.profitable,
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "forge": {
      const params = parseQuery(request, forgeQuerySchema);
      return listForge(db, {
        q: params.q,
        profitableOnly: params.profitable,
        sort: params.sort,
        limit: PAGE_SIZE,
        offset: (params.page - 1) * PAGE_SIZE,
      });
    }
    case "exchange":
      return getExchange(db);
    case "craft-everything": {
      const params = parseQuery(request, craftEverythingQuerySchema);
      return getCraftEverything(db, params.discipline);
    }
  }
}
