import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BrandMark } from "./brand-mark";

describe("BrandMark", () => {
  it("renders the shared dragon-coin logo used by the favicon", () => {
    const html = renderToString(<BrandMark className="size-6" />);
    expect(html).toContain('src="/brand-mark.png"');
    expect(html).toContain('class="size-6 object-contain"');
  });
});
