import { describe, expect, it } from "vitest";
import { clampTabTitle, MAX_TAB_TITLE_CHARS } from "./tab-title";

describe("clampTabTitle", () => {
  it("keeps a short title", () => expect(clampTabTitle("Home")).toBe("Home"));
  it("flattens whitespace and newlines", () =>
    expect(clampTabTitle("  a\n\tb   c ")).toBe("a b c"));
  it("returns undefined for empty or blank titles", () => {
    expect(clampTabTitle("")).toBeUndefined();
    expect(clampTabTitle(" \n ")).toBeUndefined();
  });
  it("caps long titles with an ellipsis", () => {
    const out = clampTabTitle("x".repeat(5000)) as string;
    expect(out).toHaveLength(MAX_TAB_TITLE_CHARS);
    expect(out.endsWith("…")).toBe(true);
  });
});
