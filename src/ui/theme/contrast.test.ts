import { describe, expect, it } from "vitest";
import { contrastRatio, luminance } from "./contrast";

describe("contrast", () => {
  it("is 21 for black on white and 1 for identical colours", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#336699", "#336699")).toBeCloseTo(1, 5);
  });
  it("is symmetric", () => {
    expect(contrastRatio("#0f1115", "#d7dae0")).toBeCloseTo(
      contrastRatio("#d7dae0", "#0f1115"),
      10,
    );
  });
  it("accepts short hex and any case", () => {
    expect(contrastRatio("#FFF", "#000")).toBeCloseTo(21, 5);
    expect(luminance("#fff")).toBeCloseTo(1, 5);
  });
  it("matches a known WCAG value", () => {
    // #767676 on white is the classic 4.54:1 AA boundary grey.
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });
  it("rejects non-hex input", () => {
    expect(() => contrastRatio("red", "#fff")).toThrow();
    expect(() => contrastRatio("rgb(0 0 0)", "#fff")).toThrow();
  });
});
