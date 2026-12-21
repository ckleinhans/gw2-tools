import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import TreasuresPage from "./page";

const ENV_KEY = "GW2TREASURES_API_KEY";
const original = process.env[ENV_KEY];

afterEach(() => {
  if (original === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = original;
  }
});

describe("treasures page", () => {
  it("says the cross-check is off when no key is configured", () => {
    delete process.env[ENV_KEY];
    const html = renderToString(<TreasuresPage />);
    expect(html).toContain("not configured");
    expect(html).toContain("Contents are not probabilities");
  });

  it("says configured without ever rendering the key", () => {
    const secret = "test-app-key-not-a-real-secret";
    process.env[ENV_KEY] = secret;
    const html = renderToString(<TreasuresPage />);
    expect(html).toContain("configured");
    expect(html).not.toContain("not configured");
    expect(html).not.toContain(secret);
  });
});
