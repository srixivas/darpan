import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast";
import { DEFAULT_THEME, PROFILES, getProfile, parseThemeSetting, resolveTheme } from "./profiles";
import { THEME_IDS, TOKEN_NAMES, type TokenName } from "./tokens";

const BODY: [TokenName, TokenName][] = [
  ["text", "bg"],
  ["text", "panel"],
  ["text", "raised"],
  ["text", "selected"],
  ["text", "selected-soft"],
  ["text", "warn-bg"],
  ["text", "chip-bg"],
  ["text", "input-bg"],
  ["muted", "bg"],
  ["muted", "panel"],
  ["muted", "raised"],
  ["muted", "chip-bg"],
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
  ["secret-fg", "secret-bg"],
];
const PILL_KEYS = TOKEN_NAMES.filter((n) => n.startsWith("pill-") && n !== "pill-fg");
const PILLS: [TokenName, TokenName][] = PILL_KEYS.map((n) => ["pill-fg", n]);
const SEMANTIC_TEXT: [TokenName, TokenName][] = [
  ["danger", "bg"], // attach errors, destructive actions
  ["info", "bg"], // Repeater informational note
  ["warn", "bg"], // Intercept warnings and queue full state
  ["warn", "warn-bg"], // Repeater warnings on their tinted surface
  ["on-accent", "accent"], // primary action labels
];
const LEGACY_STATUS_AND_CONTROL: [TokenName, TokenName][] = [
  ["accent", "bg"], // active tab/accent border on the page surface
  ["focus", "bg"], // focus outlines on the page surface
  ["danger", "bg"],
  ["warn", "bg"],
  ["ok", "bg"],
  ["info", "bg"],
  ["s1xx", "bg"],
  ["s2xx", "bg"],
  ["s3xx", "bg"],
  ["s4xx", "bg"],
  ["s5xx", "bg"],
  ["dot-on", "bg"],
  ["dot-off", "bg"],
];
const NON_TEXT_ROLES: [TokenName, TokenName][] = [
  ...(["marker-intercepted", "marker-edited", "focus", "btn-focus"] as const).flatMap((fg) =>
    (["bg", "panel", "raised", "selected"] as const).map(
      (bg) => [fg, bg] as [TokenName, TokenName],
    ),
  ),
];

const INTERACTIVE_BTN_VARIANTS = [
  "primary",
  "secondary",
  "ghost",
  "inspect",
  "ai",
  "danger",
] as const;

const BORDERED_BTN_VARIANTS = ["primary", "secondary", "inspect", "ai", "danger"] as const;

const BUTTON_TEXT_PAIRS: [TokenName, TokenName][] = [
  ...INTERACTIVE_BTN_VARIANTS.flatMap((v): [TokenName, TokenName][] => [
    [`btn-${v}-fg`, `btn-${v}-bg`],
    [`btn-${v}-fg`, `btn-${v}-hover`],
    [`btn-${v}-fg`, `btn-${v}-active`],
  ]),
  ["btn-disabled-fg", "btn-disabled-bg"],
  ["btn-secondary-fg", "panel"],
  ["btn-secondary-fg", "selected"],
  ["btn-danger-fg", "panel"],
  ["btn-danger-fg", "selected"],
];

const BUTTON_BORDER_PAIRS: [TokenName, TokenName][] = [
  ...BORDERED_BTN_VARIANTS.flatMap((v): [TokenName, TokenName][] => [
    [`btn-${v}-border`, "bg"],
    [`btn-${v}-border`, "panel"],
  ]),
  ["btn-secondary-border", "input-bg"],
  ["btn-focus", "bg"],
  ["btn-focus", "panel"],
  ["btn-focus", "btn-disabled-bg"],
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
      ...[...BODY, ...PILLS, ...BUTTON_TEXT_PAIRS].filter(
        ([a, b]) => contrastRatio(t[a], t[b]) < 4.5,
      ),
      ...SEMANTIC_TEXT.filter(([a, b]) => contrastRatio(t[a], t[b]) < 4.5),
      ...LEGACY_STATUS_AND_CONTROL.filter(([a, b]) => contrastRatio(t[a], t[b]) < 3),
      ...[...NON_TEXT_ROLES, ...BUTTON_BORDER_PAIRS].filter(
        ([a, b]) => contrastRatio(t[a], t[b]) < 3,
      ),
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
