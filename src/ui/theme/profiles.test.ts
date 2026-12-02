import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { DEFAULT_THEME, PROFILES, getProfile, parseThemeSetting, resolveTheme } from "./profiles";
import { THEME_IDS, TOKEN_NAMES, type TokenName } from "./tokens";

const BODY: [TokenName, TokenName][] = [
  ["text", "bg"],
  ["text", "panel"],
  ["text", "raised"],
  ["text", "selected"],
  ["text", "warn-bg"],
  ["muted", "bg"],
  ["ed-text", "ed-bg"],
  ["ed-gutter-fg", "ed-gutter-bg"],
  ["ed-selection", "ed-text"],
  ["text", "chip-bg"],
  ["ed-keyword", "ed-bg"],
  ["ed-string", "ed-bg"],
  ["ed-number", "ed-bg"],
  ["ed-property", "ed-bg"],
  ["ed-tag", "ed-bg"],
  ["ed-attr", "ed-bg"],
  ["ed-comment", "ed-bg"],
  ["ed-meta", "ed-bg"],
  ["ed-invalid", "ed-bg"],
];
const PILL_KEYS = TOKEN_NAMES.filter((n) => n.startsWith("pill-") && n !== "pill-fg");
const PILLS: [TokenName, TokenName][] = PILL_KEYS.map((n) => ["pill-fg", n]);
const UI: [TokenName, TokenName][] = [
  ["accent", "bg"],
  ["focus", "bg"],
  ["danger", "bg"],
  ["warn", "bg"],
  ["ok", "bg"],
  ["info", "bg"],
  ["s1xx", "bg"],
  ["s2xx", "bg"],
  ["s3xx", "bg"],
  ["s4xx", "bg"],
  ["s5xx", "bg"],
  ["marker-intercepted", "bg"],
  ["marker-edited", "bg"],
  ["dot-on", "bg"],
  ["dot-off", "bg"],
  ["on-accent", "accent"],
];

describe("profiles", () => {
  it("registers every id once with a value for every token", () => {
    expect(PROFILES.map((p) => p.id)).toEqual([...THEME_IDS]);
    for (const p of PROFILES) {
      expect(Object.keys(p.tokens).sort(), p.id).toEqual([...TOKEN_NAMES].sort());
    }
  });

  it.each(PROFILES.map((p) => [p.id] as const))("%s meets WCAG AA on key pairs", (id) => {
    const t = getProfile(id).tokens;
    const failures = [
      ...[...BODY, ...PILLS].filter(([a, b]) => contrastRatio(t[a], t[b]) < 4.5),
      ...UI.filter(([a, b]) => contrastRatio(t[a], t[b]) < 3),
    ].map(([a, b]) => `${a}/${b} ${contrastRatio(t[a], t[b]).toFixed(2)}`);
    expect(failures).toEqual([]);
  });

  it("keeps Darpan Dark at the original colours", () => {
    const t = getProfile("darpan-dark").tokens;
    expect(t).toMatchObject({
      bg: "#0f1115",
      panel: "#161a21",
      text: "#d7dae0",
      accent: "#4f8cff",
    });
    expect(t["ed-selection"]).toBe("#2b4a80");
  });

  it("monochrome has no hue in its greys", () => {
    for (const [name, v] of Object.entries(getProfile("monochrome").tokens)) {
      if (!v.startsWith("#")) continue;
      expect(v.slice(1, 3) === v.slice(3, 5) && v.slice(3, 5) === v.slice(5, 7), name).toBe(true);
    }
  });
});

describe("resolveTheme", () => {
  it("passes explicit ids through", () => {
    expect(resolveTheme("dracula", false)).toBe("dracula");
    expect(resolveTheme("light", true)).toBe("light");
  });
  it("maps system to light or the default dark", () => {
    expect(resolveTheme("system", true)).toBe("darpan-dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("parseThemeSetting", () => {
  it("accepts known values and falls back otherwise", () => {
    expect(parseThemeSetting("system")).toBe("system");
    expect(parseThemeSetting("solarized-light")).toBe("solarized-light");
    for (const bad of [undefined, null, 3, "", "neon", {}]) {
      expect(parseThemeSetting(bad)).toBe(DEFAULT_THEME);
    }
  });
});
