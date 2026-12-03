import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNotices, runtimePackages } from "../../scripts/third-party-notices.mjs";

const root = resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
};

describe("third-party notices", () => {
  const text = buildNotices(root);

  it("lists every direct runtime dependency", () => {
    for (const name of Object.keys(pkg.dependencies)) expect(text).toContain(`${name}@`);
  });

  it("lists every runtime package in the lockfile with its license text", () => {
    const pkgs = runtimePackages(root);
    expect(pkgs.length).toBeGreaterThanOrEqual(Object.keys(pkg.dependencies).length);
    for (const p of pkgs) expect(text).toContain(`${p.name}@${p.version}`);
    expect(text).toContain("Permission is hereby granted");
  });

  it("excludes dev-only packages and credits the themes", () => {
    expect(text).not.toContain("typescript@");
    expect(text).toContain("Dracula");
    expect(text).toContain("Solarized");
  });
});
