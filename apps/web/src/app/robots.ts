import type { MetadataRoute } from "next";

/**
 * Pages are crawlable; /api/ is internal-only for this site's UI and
 * stays out of indexes (routes also send X-Robots-Tag: noindex).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
  };
}
