import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderTokensCss } from "../../src/ui/theme/tokens-css";

const UI = path.resolve(import.meta.dirname, "../../src/ui");
const CSS_PATH = path.join(UI, "theme/tokens.css");

describe("tokens.css", () => {
  it("matches the profile registry (regenerate with UPDATE_TOKENS=1)", () => {
    if (process.env["UPDATE_TOKENS"]) writeFileSync(CSS_PATH, renderTokensCss());
    expect(readFileSync(CSS_PATH, "utf8")).toBe(renderTokensCss());
  });
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === "theme" ? [] : sourceFiles(p);
    return /\.(css|tsx?|html)$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

describe("no hard-coded colours", () => {
  it("keeps every colour literal inside src/ui/theme", () => {
    const offenders = sourceFiles(UI).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) =>
          COLOUR.test(line) ? `${path.relative(UI, file)}:${i + 1}: ${line.trim()}` : "",
        )
        .filter(Boolean),
    );
    expect(offenders).toEqual([]);
  });
});
