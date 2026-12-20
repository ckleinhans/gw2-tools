import { z } from "zod";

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
  health: "no-store",
} as const;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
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
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: baseHeaders(cacheControl),
  });
}

export function jsonError(error: ApiError): Response {
  return new Response(
    JSON.stringify({ error: { code: error.code, message: error.message } }),
    { status: error.status, headers: baseHeaders("no-store") },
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
    console.error("api route failed", error);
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
