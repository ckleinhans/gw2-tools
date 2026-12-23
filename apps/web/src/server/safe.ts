import { errorFields, logEvent } from "@/server/log";
import { optOutOfCache } from "@/server/no-cache";

/**
 * Page-level failure isolation: a database error renders the page's
 * empty/unavailable state instead of a 500. The real error is logged
 * server-side only. (API routes use handleApi's generic 503 instead.)
 */
export async function safe<T>(
  label: string,
  fn: () => Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    logEvent("error", "page data failed", { label, ...errorFields(error) });
    // Never cache an error/empty render (see no-cache.ts).
    await optOutOfCache();
    return fallback;
  }
}
