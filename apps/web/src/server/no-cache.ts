import { connection } from "next/server";

/**
 * Opt this render out of prerendering/ISR caching.
 *
 * Empty/unavailable renders must never be cached: ISR pages are
 * prerendered at image build time, when no database is configured,
 * so the baked HTML is the empty state. The first visitor then sees
 * empty tables while Next revalidates in the background, and only a
 * refresh shows data. Calling connection() in those paths bails out
 * of prerendering (build) and marks the response dynamic (runtime),
 * so the next request renders fresh instead of serving the empty
 * state for the whole revalidate window.
 */
export async function optOutOfCache(): Promise<void> {
  try {
    await connection();
  } catch (error) {
    // Prerender bailout must propagate so Next excludes the page.
    if (
      error instanceof Error &&
      (error as { digest?: string }).digest === "DYNAMIC_SERVER_USAGE"
    ) {
      throw error;
    }
    // Outside a request scope (tests, API handlers) there is no
    // page cache to opt out of; ignore.
  }
}
