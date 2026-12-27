import { describe, expect, it, vi } from "vitest";

import {
  issueBody,
  issueTitle,
  postReport,
  type ReportDeps,
} from "@/server/report";
import { SlidingWindowLimiter } from "@/server/rate-limit";

function deps(overrides: Partial<ReportDeps> = {}): ReportDeps {
  return {
    env: { GITHUB_ISSUES_TOKEN: "test-token", GW2_BUILD_ID: "abc123" },
    fetchImpl: vi.fn(async () =>
      Response.json({ html_url: "https://github.com/x/y/issues/1", number: 1 }),
    ) as unknown as typeof fetch,
    limiter: new SlidingWindowLimiter(),
    now: () => new Date("2026-12-27T00:00:00Z"),
    ...overrides,
  };
}

function request(fields: Record<string, string>, file?: File): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set("attachment", file);
  return new Request("https://example.com/api/report", {
    method: "POST",
    body: form,
    headers: { origin: "https://example.com", host: "example.com" },
  });
}

const valid = {
  type: "bug",
  description: "Table header overlaps rows on mobile Safari.",
  snapshot: JSON.stringify({
    url: "/spread?sort=profit",
    viewport: "390x844",
    userAgent: "Safari",
  }),
};

describe("report", () => {
  it("titles and bodies carry snapshot, no secrets", () => {
    expect(issueTitle("feature", "Add alerts\nmore")).toBe(
      "[Feature] Add alerts",
    );
    const body = issueBody({
      type: "bug",
      description: "Broken",
      snapshot: { url: "/bags", viewport: "390x844", userAgent: "Safari" },
      build: "abc",
    });
    expect(body).toContain("/bags");
    expect(body).not.toContain("apiKey");
  });

  it("creates a labeled issue", async () => {
    const d = deps();
    const response = await postReport(request(valid), d);
    expect(response.status).toBe(201);
    const call = vi.mocked(d.fetchImpl).mock.calls[0];
    const sent = JSON.parse(String((call?.[1] as RequestInit).body)) as {
      labels: string[];
      title: string;
    };
    expect(sent.labels).toEqual(["bug-report"]);
    expect(sent.title).toContain("[Bug]");
  });

  it("uploads attachment then links it", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("uploads.github.com"))
        return Response.json({
          url: "https://github.com/user-attachments/assets/abc",
        });
      if (url.endsWith("/repos/ckleinhans/gw2-tools"))
        return Response.json({ id: 42 });
      return Response.json({
        html_url: "https://github.com/x/y/issues/2",
        number: 2,
      });
    }) as unknown as typeof fetch;
    const file = new File([new Uint8Array([1, 2])], "shot.png", {
      type: "image/png",
    });
    const response = await postReport(
      request(valid, file),
      deps({ fetchImpl }),
    );
    expect(response.status).toBe(201);
    const issueCall = vi.mocked(fetchImpl).mock.calls[2];
    expect(String((issueCall?.[1] as RequestInit).body)).toContain(
      "user-attachments",
    );
  });

  it("503 with fallback when token unset", async () => {
    const response = await postReport(request(valid), deps({ env: {} }));
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("issues/new");
  });

  it("rejects short descriptions and bad files", async () => {
    expect(
      (await postReport(request({ ...valid, description: "bad" }), deps()))
        .status,
    ).toBe(400);
    const file = new File(["x"], "x.txt", { type: "text/plain" });
    expect((await postReport(request(valid, file), deps())).status).toBe(400);
  });
});
