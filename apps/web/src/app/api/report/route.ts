import { postReport } from "@/server/report";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return postReport(request);
}
