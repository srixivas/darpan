import { describe, expect, it } from "vitest";
import { clampHighlightSpan } from "./highlight-span";

describe("clampHighlightSpan", () => {
  it("preserves valid spans within document bounds", () => {
    expect(clampHighlightSpan({ start: 5, end: 12, seq: 1 }, 20)).toEqual({ anchor: 5, head: 12 });
  });

  it("clamps negative and out-of-range offsets safely", () => {
    expect(clampHighlightSpan({ start: -4, end: 100, seq: 2 }, 15)).toEqual({
      anchor: 0,
      head: 15,
    });
    expect(clampHighlightSpan({ start: 30, end: 10, seq: 3 }, 15)).toEqual({
      anchor: 15,
      head: 15,
    });
  });
});
