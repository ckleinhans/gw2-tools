import { z } from "zod";

import { ApiError, handleApi, jsonOk } from "@/server/api";
import { verifyTurnstile } from "@/server/account";
import { assertSameOrigin } from "@/server/account-routes";
import { clientKey, SlidingWindowLimiter } from "@/server/rate-limit";

/**
 * Bug / feature reports -> GitHub issues.
 *
 * The form posts multipart: type, description, a client snapshot
 * (URL, viewport, browser — never the GW2 API key or account data),
 * and an optional screenshot/video. When GITHUB_ISSUES_TOKEN is set
 * (fine-grained PAT, Issues write on this repo only; Contents write
 * too if attachments should upload), the server creates a labeled
 * issue. Attachments upload to GitHub's user-attachments store
 * (uploads.github.com, the same endpoint the web UI uses; not a
 * documented public API) and embed in the issue — nothing is
 * committed to the repo. Unset token: 503 with a link to
 * the public new-issue form so the report is not lost.
 */

const MAX_DESCRIPTION = 4_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

export const reportSnapshotSchema = z.object({
  url: z.string().max(500),
  viewport: z.string().max(40),
  userAgent: z.string().max(300),
  language: z.string().max(40).optional(),
});

export type ReportSnapshot = z.infer<typeof reportSnapshotSchema>;

export interface ReportDeps {
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  limiter: SlidingWindowLimiter;
  now: () => Date;
}

const globalStore = globalThis as typeof globalThis & {
  __gw2ReportLimiter?: SlidingWindowLimiter;
};

export function defaultReportDeps(): ReportDeps {
  globalStore.__gw2ReportLimiter ??= new SlidingWindowLimiter();
  return {
    env: process.env,
    fetchImpl: fetch,
    limiter: globalStore.__gw2ReportLimiter,
    now: () => new Date(),
  };
}

function repoOf(env: ReportDeps["env"]): string {
  return env.GITHUB_ISSUES_REPO ?? "ckleinhans/gw2-tools";
}

export function issueTitle(
  type: "bug" | "feature",
  description: string,
): string {
  const first = description.trim().split("\n")[0] ?? "";
  const short = first.length > 80 ? `${first.slice(0, 77)}...` : first;
  return `${type === "bug" ? "[Bug]" : "[Feature]"} ${short}`;
}

export function issueBody(input: {
  type: "bug" | "feature";
  description: string;
  snapshot: ReportSnapshot;
  build: string;
  attachmentUrl?: string | undefined;
}): string {
  const lines = [
    input.description.trim(),
    "",
    "---",
    `Reported from the site ${input.type === "bug" ? "bug" : "feature"} form.`,
    "",
    `- Page: ${input.snapshot.url}`,
    `- Viewport: ${input.snapshot.viewport}`,
    `- Browser: ${input.snapshot.userAgent}`,
  ];
  if (input.snapshot.language)
    lines.push(`- Language: ${input.snapshot.language}`);
  lines.push(`- Build: ${input.build}`);
  if (input.attachmentUrl) {
    const isImage =
      /\.(png|jpe?g|gif|webp)(\?|$)/i.test(input.attachmentUrl) ||
      input.attachmentUrl.includes("user-attachments");
    lines.push(
      "",
      isImage ? `![attachment](${input.attachmentUrl})` : input.attachmentUrl,
    );
  }
  return lines.join("\n");
}

async function github(
  deps: ReportDeps,
  path: string,
  init: RequestInit,
): Promise<Response> {
  return deps.fetchImpl(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${deps.env.GITHUB_ISSUES_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...init.headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
}

async function uploadAttachment(
  deps: ReportDeps,
  file: File,
): Promise<string | undefined> {
  const repoResponse = await github(deps, `/repos/${repoOf(deps.env)}`, {
    method: "GET",
  });
  if (!repoResponse.ok) return undefined;
  const repo = (await repoResponse.json()) as { id?: number };
  if (!repo.id) return undefined;
  const query = new URLSearchParams({
    repository_id: String(repo.id),
    name: file.name,
    content_type: file.type,
  });
  const response = await deps.fetchImpl(
    `https://uploads.github.com/user-attachments/assets?${query}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deps.env.GITHUB_ISSUES_TOKEN}`,
        "Content-Type": file.type,
      },
      body: await file.arrayBuffer(),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) return undefined;
  const result = (await response.json()) as { url?: string };
  return result.url;
}

export async function postReport(
  request: Request,
  deps: ReportDeps = defaultReportDeps(),
): Promise<Response> {
  return handleApi(async () => {
    assertSameOrigin(request);
    const key = clientKey(request, deps.env);
    const limit = deps.limiter.check(`report:${key}`, 5, 60 * 60 * 1000);
    if (!limit.allowed) {
      throw new ApiError(
        429,
        "rate_limited",
        "Too many reports; try again later.",
        Math.ceil(limit.retryAfterMs / 1000),
      );
    }
    if (!deps.env.GITHUB_ISSUES_TOKEN) {
      return jsonOk(
        {
          configured: false,
          fallbackUrl: `https://github.com/${repoOf(deps.env)}/issues/new`,
        },
        "no-store",
        503,
      );
    }
    const form = await request.formData().catch(() => null);
    if (!form) throw new ApiError(400, "bad_request", "Invalid form.");
    const type = form.get("type");
    const description = form.get("description");
    if (type !== "bug" && type !== "feature") {
      throw new ApiError(400, "bad_request", "Pick bug or feature request.");
    }
    if (typeof description !== "string" || description.trim().length < 10) {
      throw new ApiError(
        400,
        "bad_request",
        "Describe it in a bit more detail.",
      );
    }
    if (description.length > MAX_DESCRIPTION) {
      throw new ApiError(400, "bad_request", "Description is too long.");
    }
    const snapshotRaw = form.get("snapshot");
    const snapshot = reportSnapshotSchema.safeParse(
      typeof snapshotRaw === "string" ? JSON.parse(snapshotRaw || "{}") : {},
    );
    if (!snapshot.success) {
      throw new ApiError(400, "bad_request", "Invalid snapshot.");
    }
    const turnstile = form.get("turnstileToken");
    await verifyTurnstile(
      typeof turnstile === "string" ? turnstile : undefined,
      key.replace(/^ip:/, ""),
      { secret: deps.env.TURNSTILE_SECRET_KEY, fetchImpl: deps.fetchImpl },
    );
    const file = form.get("attachment");
    let attachmentUrl: string | undefined;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_FILE_BYTES) {
        throw new ApiError(400, "bad_request", "Attachment is over 10 MB.");
      }
      if (!ALLOWED_TYPES.has(file.type)) {
        throw new ApiError(400, "bad_request", "Attach an image or video.");
      }
      attachmentUrl = await uploadAttachment(deps, file);
    }
    const response = await github(deps, `/repos/${repoOf(deps.env)}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: issueTitle(type, description),
        body: issueBody({
          type,
          description,
          snapshot: snapshot.data,
          build: deps.env.GW2_BUILD_ID ?? "unknown",
          attachmentUrl,
        }),
        labels: [type === "bug" ? "bug-report" : "feature-request"],
      }),
    });
    if (!response.ok) {
      throw new ApiError(
        502,
        "github_failed",
        "Could not create the issue; try again.",
      );
    }
    const issue = (await response.json()) as {
      html_url?: string;
      number?: number;
    };
    return jsonOk(
      { configured: true, issueUrl: issue.html_url, issueNumber: issue.number },
      "no-store",
      201,
    );
  });
}
