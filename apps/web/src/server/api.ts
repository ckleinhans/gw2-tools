import { z } from "zod";

import { errorFields, logEvent } from "@/server/log";

/**
 * Internal API conventions (Component 7).
 *
 * There is NO public JSON API: these route handlers exist only for
 * this site's own UI (first-party, same-origin). Consequences:
 * - No CORS headers are emitted, so browsers block cross-origin reads.
 * - `X-Robots-Tag: noindex` + robots.txt keep crawlers out of /api/.
 * - Responses are anonymous and cacheable at the CDN/browser with
 *   stale-while-revalidate; nothing here is personalized.
 * - Every input is validated with Zod; sort orders are whitelisted
 *   enums, never interpolated identifiers.
 * - Errors are generic JSON (`{ error: { code, message } }`); stack
 *   traces and SQL details never leave the server.
 */

export const CACHE = {
  /** Rankings/front page: recomputed on the ~10 minute price cycle. */
  rankings: "public, max-age=60, stale-while-revalidate=300",
  item: "public, max-age=60, stale-while-revalidate=300",
  search: "public, max-age=30, stale-while-revalidate=120",
  /** Tool tables derive from the same ~10 minute compute cadence. */
  tools: "public, max-age=60, stale-while-revalidate=300",
  /** Craft solving is a POST against current prices; never cached. */
  craft: "no-store",
  health: "no-store",
  /** Personalized account data; never cached anywhere. */
  account: "no-store",
} as const;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Seconds for a Retry-After header (429s), when known. */
  readonly retryAfterSeconds: number | undefined;
  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function badRequest(message: string): ApiError {
  return new ApiError(400, "bad_request", message);
}

export function notFound(message = "Not found"): ApiError {
  return new ApiError(404, "not_found", message);
}

export function unavailable(
  message = "Data is temporarily unavailable",
): ApiError {
  return new ApiError(503, "unavailable", message);
}

function baseHeaders(cacheControl: string): HeadersInit {
  return {
    "Cache-Control": cacheControl,
    "X-Robots-Tag": "noindex",
    "Content-Type": "application/json; charset=utf-8",
  };
}

export function jsonOk(
  data: unknown,
  cacheControl: string,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...baseHeaders(cacheControl), ...extraHeaders },
  });
}

export function jsonError(
  error: ApiError,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({ error: { code: error.code, message: error.message } }),
    {
      status: error.status,
      headers: {
        ...baseHeaders("no-store"),
        ...(error.retryAfterSeconds !== undefined
          ? { "Retry-After": String(error.retryAfterSeconds) }
          : {}),
        ...extraHeaders,
      },
    },
  );
}

/**
 * Run a route handler body, mapping failures to generic JSON.
 * Unexpected errors (including database failures) become 503 with no
 * internal detail; the real error is logged server-side only.
 */
export async function handleApi(
  fn: () => Promise<Response>,
): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) return jsonError(error);
    logEvent("error", "api route failed", errorFields(error));
    return jsonError(unavailable());
  }
}

/** Parse + validate query params; throws ApiError(400) on bad input. */
export function parseQuery<T extends z.ZodType>(
  request: Request,
  schema: T,
): z.infer<T> {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const result = schema.safeParse(params);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ]
      .filter(Boolean)
      .join(", ");
    throw badRequest(
      fields ? `Invalid query parameters: ${fields}` : "Invalid query",
    );
  }
  return result.data;
}

/** Parse + validate a path segment; throws ApiError(400) on bad input. */
export function parseSegment<T extends z.ZodType>(
  value: string,
  schema: T,
): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw badRequest("Invalid identifier");
  return result.data;
}

/** Parse + validate a JSON body; throws ApiError(400) on bad input. */
export async function parseBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ]
      .filter(Boolean)
      .join(", ");
    throw badRequest(fields ? `Invalid body: ${fields}` : "Invalid body");
  }
  return result.data;
}

// --- Shared parameter schemas -------------------------------------------

/** Item id path segment: positive integer, bounded to int4 range. */
export const itemIdSchema = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(z.number().int().positive().max(2_147_483_647));

export const historyRangeSchema = z.enum(["7d", "30d", "90d", "1y", "all"]);

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  sort: z
    .enum(["relevance", "name", "sell-price", "buy-price"])
    .default("relevance"),
  tradable: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const itemQuerySchema = z.object({
  range: historyRangeSchema.default("all"),
});

export const rankingsQuerySchema = z.object({
  category: z
    .enum([
      "spread-profit",
      "spread-roi",
      "craft-profit",
      "craft-roi",
      "delta-up",
      "delta-down",
      "salvage-profit",
      "container-profit",
      "forge-profit",
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(25).default(25),
});

// --- Tool-page parameter schemas (Component 8b) ------------------------------
// Internal-only like every route here. Defaults match the pages so the
// UI and API agree; invalid values are 400s (pages fall back instead).

const toolQueryParam = z.string().trim().max(100).default("");
const toolPageParam = z.coerce.number().int().min(1).max(1000).default(1);
const toolBoolParam = (defaultValue: boolean) =>
  z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(defaultValue);
const optionalInt = (min: number, max: number) =>
  z.coerce.number().int().min(min).max(max).optional();
const optionalNumber = (min: number, max: number) =>
  z.coerce.number().min(min).max(max).optional();

export const DISCIPLINE_VALUES = [
  "Armorsmith",
  "Artificer",
  "Chef",
  "Huntsman",
  "Jeweler",
  "Leatherworker",
  "Scribe",
  "Tailor",
  "Weaponsmith",
] as const;

export const recipesQuerySchema = z.object({
  q: toolQueryParam,
  discipline: z.enum(DISCIPLINE_VALUES).optional(),
  minRating: optionalInt(0, 500),
  maxRating: optionalInt(0, 500),
  profitable: toolBoolParam(false),
  cheapest: toolBoolParam(true),
  minSupply: optionalInt(0, 1_000_000_000),
  minDemand: optionalInt(0, 1_000_000_000),
  sort: z.enum(["profit", "roi", "rating", "name", "cost"]).default("profit"),
  page: toolPageParam,
});

export const spreadQuerySchema = z.object({
  q: toolQueryParam,
  profitable: toolBoolParam(true),
  minProfit: optionalInt(-1_000_000_000, 1_000_000_000),
  /** Minimum ROI in percent (10 means 10%). */
  minRoi: optionalNumber(-1000, 100_000),
  minDemand: optionalInt(0, 1_000_000_000),
  minSupply: optionalInt(0, 1_000_000_000),
  sort: z
    .enum(["profit", "roi", "name", "buy-price", "sell-price"])
    .default("profit"),
  page: toolPageParam,
});

export const deltaQuerySchema = z.object({
  q: toolQueryParam,
  window: z.enum(["1d", "7d", "30d"]).default("7d"),
  direction: z.enum(["all", "up", "down"]).default("all"),
  minPercent: optionalNumber(0, 100_000),
  minReference: optionalInt(0, 1_000_000_000),
  minQuantity: optionalInt(0, 1_000_000_000),
  minDemand: optionalInt(0, 1_000_000_000),
  sort: z
    .enum(["percent-desc", "percent-asc", "abs-desc", "combo", "name"])
    .default("percent-desc"),
  page: toolPageParam,
});

export const bagsQuerySchema = z.object({
  q: toolQueryParam,
  profitable: toolBoolParam(false),
  sort: z.enum(["profit", "ev", "name"]).default("profit"),
  page: toolPageParam,
});

export const salvageQuerySchema = z.object({
  q: toolQueryParam,
  rarity: z
    .enum([
      "Junk",
      "Basic",
      "Fine",
      "Masterwork",
      "Rare",
      "Exotic",
      "Ascended",
      "Legendary",
    ])
    .optional(),
  profitable: toolBoolParam(false),
  sort: z.enum(["profit", "net", "ev", "name"]).default("profit"),
  page: toolPageParam,
});

export const forgeQuerySchema = z.object({
  q: toolQueryParam,
  profitable: toolBoolParam(false),
  sort: z.enum(["profit", "name", "cost"]).default("profit"),
  page: toolPageParam,
});

export const craftEverythingQuerySchema = z.object({
  discipline: z.enum(DISCIPLINE_VALUES).optional(),
});

export const TOOL_NAMES = [
  "recipes",
  "spread",
  "delta",
  "bags",
  "salvage",
  "forge",
  "exchange",
  "craft-everything",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/** POST /api/craft body. Bounds keep anonymous solving cheap. */
export const craftBodySchema = z.object({
  items: z
    .array(
      z.object({
        itemId: z.number().int().positive().max(2_147_483_647),
        quantity: z.number().int().min(1).max(10_000),
      }),
    )
    .min(1)
    .max(25),
  priceMode: z.enum(["buy-order", "instant-buy"]).default("buy-order"),
  /**
   * Apply the connected account's owned inventory/unlocks/disciplines
   * (session cookie required). The API key itself is never sent here.
   */
  useAccount: z.boolean().default(false),
});

/**
 * POST /api/account/session body. The API key travels in this POST
 * body only — never a URL, cookie, or log — and is discarded after
 * the session subtoken is minted (server/account.ts). Length bounds
 * only; no format assumption beyond "no whitespace".
 */
export const accountSessionBodySchema = z.strictObject({
  apiKey: z
    .string()
    .trim()
    .min(20)
    .max(200)
    .regex(/^\S+$/, "apiKey must not contain whitespace"),
  turnstileToken: z.string().min(1).max(4096).optional(),
});

/** POST /api/account body (overview fetch for the session cookie). */
export const accountOverviewBodySchema = z.strictObject({
  refresh: z.boolean().default(false),
});

/** GET /api/items/batch?ids=1,2,3 */
export const batchQuerySchema = z.object({
  ids: z
    .string()
    .regex(/^\d{1,10}(,\d{1,10}){0,49}$/)
    .transform((value) => value.split(",").map(Number))
    .pipe(z.array(z.number().int().positive().max(2_147_483_647)).max(50)),
});
