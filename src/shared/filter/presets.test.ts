import { describe, expect, it } from "vitest";
import { BUILT_IN_PRESETS, MAX_PRESETS, parsePresets, savePreset } from "./presets";
import { compile } from "./query";

describe("built-in presets", () => {
  it("are valid queries", () => {
    for (const p of BUILT_IN_PRESETS) {
      expect(compile(p.query, { inScope: () => true }).ok, p.name).toBe(true);
    }
  });
});

describe("parsePresets", () => {
  it("keeps well-formed entries and drops the rest", () => {
    const stored = [
      { name: " Mine ", query: "a" },
      { name: "Mine", query: "dup" },
      { name: "", query: "x" },
      { name: "n", query: 5 },
      null,
      "str",
      { name: "x".repeat(41), query: "q" },
      { name: "long", query: "q".repeat(3000) },
    ];
    expect(parsePresets(stored)).toEqual([{ name: "Mine", query: "a" }]);
  });

  it("tolerates non-arrays and caps the count", () => {
    expect(parsePresets(undefined)).toEqual([]);
    expect(parsePresets({})).toEqual([]);
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `p${i}`, query: "q" }));
    expect(parsePresets(many)).toHaveLength(MAX_PRESETS);
  });
});

describe("savePreset", () => {
  it("adds, replaces by name and refuses blanks and built-in names", () => {
    const a = savePreset([], " Mine ", "x");
    expect(a).toEqual([{ name: "Mine", query: "x" }]);
    expect(savePreset(a, "Mine", "y")).toEqual([{ name: "Mine", query: "y" }]);
    expect(savePreset(a, "  ", "y")).toEqual(a);
    expect(savePreset(a, "Errors", "y")).toEqual(a);
  });

  it("refuses to grow past the cap", () => {
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => ({ name: `p${i}`, query: "q" }));
    expect(savePreset(full, "new", "q")).toHaveLength(MAX_PRESETS);
    expect(savePreset(full, "p0", "z")).toHaveLength(MAX_PRESETS);
  });
});
