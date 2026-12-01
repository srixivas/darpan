import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { PROFILES } from "../../src/ui/theme/profiles";
import { renderTokensCss } from "../../src/ui/theme/tokens-css";

const UI = path.resolve(import.meta.dirname, "../../src/ui");
const BOOT = path.resolve(import.meta.dirname, "../../public/theme-boot.js");
const CSS_PATH = path.join(UI, "theme/tokens.css");

describe("tokens.css", () => {
  it("matches the profile registry (regenerate with `npm run tokens`)", () => {
    if (process.env["UPDATE_TOKENS"]) writeFileSync(CSS_PATH, renderTokensCss());
    const onDisk = readFileSync(CSS_PATH, "utf8");
    expect(onDisk === renderTokensCss(), "tokens.css is stale: run `npm run tokens`").toBe(true);
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === "theme" ? [] : sourceFiles(p);
    return /\.(css|tsx?|html)$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

const NAMED =
  "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|cyan|magenta|silver|gold|navy|teal|maroon|olive|lime|aqua|fuchsia|brown|crimson|coral|salmon|tomato|violet|indigo|ivory|beige|khaki|lavender|plum|tan";
// Hex literals (not `href="#id"` anchors) and colour functions, in any file.
const LITERAL = new RegExp(
  String.raw`(?<![="'\w&])#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(`,
  "i",
);
// Named colours only count where a CSS value is expected, so only scan CSS declarations.
const NAMED_VALUE = new RegExp(
  String.raw`^\s*[a-z-]+\s*:.*(?:[:\s,(])(?:${NAMED})\s*(?:[;,)!}]|$)`,
  "i",
);
const COLOUR = { test: (line: string) => LITERAL.test(line) || NAMED_VALUE.test(line) };

function offendingLines(file: string): string[] {
  const css = file.endsWith(".css");
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => LITERAL.test(line) || (css && NAMED_VALUE.test(line)))
    .map(({ line, n }) => `${path.relative(UI, file)}:${n}: ${line.trim()}`);
}

describe("no hard-coded colours", () => {
  it("keeps every colour literal inside src/ui/theme", () => {
    expect(sourceFiles(UI).flatMap(offendingLines)).toEqual([]);
  });

  it("flags what it should and ignores anchors", () => {
    const hit = (s: string) => COLOUR.test(s);
    for (const bad of [
      "color: red;",
      "  background: #fff;",
      "x: rgb(0 0 0);",
      "a: color-mix(in srgb, red, blue)",
      "color: White;",
      "border-color: oklch(1 0 0)",
    ]) {
      expect(hit(bad), bad).toBe(true);
    }
    for (const ok of [
      '<a href="#main">',
      "color: var(--red);",
      "background: transparent;",
      "content: '#abc'",
      "color: inherit;",
    ]) {
      expect(hit(ok), ok).toBe(false);
    }
  });
});

describe("theme-boot.js", () => {
  function boot(stored: string | null, systemDark: boolean) {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = {};
    vm.runInNewContext(readFileSync(BOOT, "utf8"), {
      document: {
        documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v), style },
      },
      localStorage: { getItem: () => stored },
      matchMedia: () => ({ matches: systemDark }),
    });
    return { theme: attrs["data-theme"], scheme: style["colorScheme"] };
  }

  it.each(PROFILES.map((p) => [p.id, p.isDark] as const))(
    "applies %s with the right color-scheme",
    (id, isDark) => {
      expect(boot(id, !isDark)).toEqual({ theme: id, scheme: isDark ? "dark" : "light" });
    },
  );

  it("resolves system and falls back to the default", () => {
    expect(boot("system", false)).toEqual({ theme: "light", scheme: "light" });
    expect(boot("system", true)).toEqual({ theme: "darpan-dark", scheme: "dark" });
    expect(boot(null, false).theme).toBe("darpan-dark");
    expect(boot("bogus", false).theme).toBe("darpan-dark");
  });
});
