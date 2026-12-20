import {
  deleteAccountSession,
  getAccountSession,
  postAccountSession,
} from "@/server/account-routes";

/**
 * Account session endpoints (internal, first-party only).
 *
 * POST connects a GW2 API key: the key arrives in the POST body,
 * is used server-side once to mint a scoped expiring subtoken, and
 * is discarded; the browser only ever holds the subtoken in a
 * signed httpOnly cookie. GET reports session status, DELETE
 * forgets it. See README.md.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return postAccountSession(request);
}

export async function GET(request: Request): Promise<Response> {
  return getAccountSession(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return deleteAccountSession(request);
}
