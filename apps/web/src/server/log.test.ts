import { describe, expect, it } from "vitest";

import { formatLogLine, redactLogString } from "@/server/log";

describe("structured logging (web)", () => {
  it("emits one JSON line tagged component=web", () => {
    const parsed = JSON.parse(
      formatLogLine(
        "error",
        "api route failed",
        { errorMessage: "boom" },
        new Date("2026-12-20T00:00:00Z"),
      ),
    );
    expect(parsed).toEqual({
      ts: "2026-12-20T00:00:00.000Z",
      level: "error",
      component: "web",
      msg: "api route failed",
      errorMessage: "boom",
    });
  });

  it("redacts credentials and key shapes from messages and fields", () => {
    const line = formatLogLine("error", "x", {
      errorMessage: "postgresql://gw2_web:s3cret@db:5432/gw2 access_token=abc",
    });
    expect(line).not.toContain("s3cret");
    expect(line).not.toContain("access_token=abc");
    expect(redactLogString("plain")).toBe("plain");
  });
});
