import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BrandMark } from "./brand-mark";

describe("BrandMark", () => {
  it("renders the shared dragon mark used by the favicon", () => {
    const { container } = render(<BrandMark className="size-6" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 64 64");
    expect(container.innerHTML).toContain("#dc2626");
  });
});
