import { postAccountOverview } from "@/server/account-routes";

/**
 * POST /api/account — account overview for the session cookie
 * (wallet, inventory summary, disciplines, daily crafting).
 * Personalized: no-store, rate-limited, same-origin only.
 * See README.md.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return postAccountOverview(request);
}
