import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEST_HOOK_MARKERS, findTestHooks } from "../../scripts/check-dist.mjs";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function build(files: Record<string, string>): string {
  dir = mkdtempSync(join(tmpdir(), "darpan-dist-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe("findTestHooks", () => {
  it("passes a build without the markers", () => {
    expect(findTestHooks(build({ "background.js": "x", "assets/main.js": "y" }))).toEqual([]);
  });
  it("flags the shared granted-set key on its own", () => {
    expect(TEST_HOOK_MARKERS).toContain("aiAssistTestGranted");
    expect(findTestHooks(build({ "assets/main-2.js": 'get("aiAssistTestGranted")' }))).toEqual([
      join("assets", "main-2.js"),
    ]);
  });
  it("flags every marker in nested files", () => {
    for (const marker of TEST_HOOK_MARKERS) {
      expect(findTestHooks(build({ "assets/main-1.js": `get("${marker}")` }))).toEqual([
        join("assets", "main-1.js"),
      ]);
    }
  });
});
