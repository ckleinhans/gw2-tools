import {
  ApiError,
  CACHE,
  craftBodySchema,
  handleApi,
  jsonError,
  jsonOk,
  parseBody,
  unavailable,
} from "@/server/api";
import { accountContextForCraft } from "@/server/account-routes";
import { clearSessionCookieHeader } from "@/server/account-session";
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
 *
 * With `useAccount: true`, the connected account's owned inventory,
 * unlocked recipes, and discipline ratings feed the solver via the
 * session cookie (rate-limited, same-origin checked). The API key
 * itself is never sent to this endpoint. See README.md.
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
    let account;
    if (body.useAccount) {
      try {
        account = (await accountContextForCraft(request)).context;
      } catch (error) {
        // Expired session: clear the cookie so the UI reconnects
        // instead of retrying with a dead subtoken.
        if (error instanceof ApiError && error.code === "session_expired") {
          return jsonError(error, {
            "Set-Cookie": clearSessionCookieHeader(),
          });
        }
        throw error;
      }
    }
    const [result, freshness] = await Promise.all([
      solveCraftList(db, targets, body.priceMode, account),
      getFreshness(db),
    ]);
    return jsonOk({ result, freshness }, CACHE.craft);
  });
}
