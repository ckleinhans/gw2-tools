import { describe, expect, it } from "vitest";

import { errorFields, formatLogLine, redactLogString } from "./log.js";

describe("structured logging", () => {
  it("emits one JSON line with ts/level/component/msg/fields", () => {
    const line = formatLogLine(
      "info",
      "job sync-prices success",
      { job: "sync-prices", rowsProcessed: 42 },
      new Date("2026-12-20T00:00:00Z"),
    );
    expect(JSON.parse(line)).toEqual({
      ts: "2026-12-20T00:00:00.000Z",
      level: "info",
      component: "worker",
      msg: "job sync-prices success",
      job: "sync-prices",
      rowsProcessed: 42,
    });
  });

  it("redacts connection strings, tokens, and GW2 API keys", () => {
    const key =
      "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEEEEEEEEEE-FFFF-0000-1111-222222222222";
    const line = formatLogLine("error", `failed ${key}`, {
      errorMessage:
        "connect postgresql://gw2_worker:s3cret@db:5432/gw2 " +
        "access_token=abc123 Bearer xyz.123",
      nested: { url: "postgres://u:p@host/db" },
    });
    expect(line).not.toContain("s3cret");
    expect(line).not.toContain("abc123");
    expect(line).not.toContain("xyz.123");
    expect(line).not.toContain(key);
    expect(line).not.toContain("u:p@host");
    expect(redactLogString("plain text")).toBe("plain text");
  });

  it("errorFields carries name/message without throwing on non-Errors", () => {
    expect(errorFields(new Error("boom"))).toMatchObject({
      errorName: "Error",
      errorMessage: "boom",
    });
    expect(errorFields("nope")).toEqual({ errorMessage: "nope" });
  });
});
