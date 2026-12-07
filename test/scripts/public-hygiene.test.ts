import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PERMISSIONS,
  checkLockfile,
  checkManifest,
  checkPaths,
  checkRegistry,
  checkUiRegistry,
  checkSizes,
  checkText,
  runChecks,
} from "../../scripts/check-public-hygiene.mjs";

describe("checkText", () => {
  it("flags home paths and private markers", () => {
    expect(checkText("a.ts", "x = '/Users/someone/code'")).toHaveLength(1);
    expect(checkText("a.ts", "p = '/home/someone/code/'")).toHaveLength(1);
    expect(checkText("a.md", "see darpan-private")).toHaveLength(1);
    expect(checkText("a.md", "Darpan-Pro build")).toHaveLength(1);
    expect(checkText("a.md", "darpan-pro")).toHaveLength(1);
  });
  it("allows file-format names that merely start with a marker word", () => {
    expect(checkText("a.md", "format darpan-project")).toEqual([]);
    expect(checkText("a.md", "format darpan-projects")).toEqual([]);
    expect(checkText("a.md", "Darpan-Projection")).toEqual([]);
  });
  it("does not flag url paths such as /v1/users/", () => {
    expect(checkText("a.ts", "/v[0-9]+/users/\\d+")).toEqual([]);
  });
  it("flags offensive vocabulary only under src/ and public/", () => {
    expect(checkText("src/a.ts", "const wordlist = []")).toHaveLength(1);
    expect(checkText("src/a.ts", "// Intruder mode")).toHaveLength(1);
    expect(checkText("public/x.js", "steal()")).toHaveLength(1);
    expect(checkText("BACKLOG.md", "payload list")).toEqual([]);
  });
  it("skips the checker itself", () => {
    expect(checkText("scripts/check-public-hygiene.mjs", "/Users/x")).toEqual([]);
  });
});

describe("checkPaths", () => {
  it("flags forbidden paths", () => {
    const bad = [
      "plugins/a.ts",
      "private/x",
      "src/payloads/a.txt",
      "test/wordlists/b",
      "src/x.private.ts",
    ];
    expect(checkPaths(bad)).toHaveLength(bad.length);
    expect(checkPaths(["src/background/index.ts", "src/ui/private-note.ts"])).toEqual([]);
  });
});

describe("checkManifest", () => {
  const ok = { permissions: [...PERMISSIONS].reverse() };
  it("accepts exactly the allowlist", () => expect(checkManifest(ok)).toEqual([]));
  it("rejects extra or missing permissions", () => {
    expect(checkManifest({ permissions: [...PERMISSIONS, "cookies"] })).toHaveLength(1);
    expect(checkManifest({ permissions: PERMISSIONS.slice(1) })).toHaveLength(1);
  });
  it("rejects key and host permissions", () => {
    expect(checkManifest({ ...ok, key: "abc" })).toHaveLength(1);
    expect(checkManifest({ ...ok, host_permissions: ["<all_urls>"] })).toHaveLength(1);
  });
});

describe("checkLockfile", () => {
  it("accepts npmjs and rejects other registries", () => {
    const good = {
      packages: {
        "": {},
        "node_modules/a": { resolved: "https://registry.npmjs.org/a/-/a-1.tgz" },
      },
    };
    expect(checkLockfile(good)).toEqual([]);
    const bad = { packages: { "node_modules/b": { resolved: "https://npm.example.com/b.tgz" } } };
    expect(checkLockfile(bad)).toHaveLength(1);
  });
});

describe("checkSizes", () => {
  it("flags files over 1 MB", () => {
    expect(
      checkSizes([
        ["a", 1024 * 1024],
        ["b", 1024 * 1024 + 1],
      ]),
    ).toHaveLength(1);
  });
});

describe("current tree", () => {
  it("passes", () => {
    expect(runChecks(resolve(import.meta.dirname, "../.."))).toEqual([]);
  });
});

describe("registry invariant", () => {
  it("accepts the empty registry, with comments", () => {
    const text = `/** doc */\nexport const PLUGINS: readonly DarpanPlugin[] = [];\n`;
    expect(checkRegistry(text)).toEqual([]);
  });
  it("flags a non-empty registry and a commented-out empty one", () => {
    expect(checkRegistry("export const PLUGINS: readonly DarpanPlugin[] = [a];")).toHaveLength(1);
    expect(checkRegistry("// export const PLUGINS: readonly DarpanPlugin[] = [];")).toHaveLength(1);
  });
  it("flags a non-empty UI registry and a commented-out empty one", () => {
    expect(checkUiRegistry("export const UI_PLUGINS: readonly DarpanUiPlugin[] = [];")).toEqual([]);
    expect(
      checkUiRegistry("export const UI_PLUGINS: readonly DarpanUiPlugin[] = [a];"),
    ).toHaveLength(1);
    expect(
      checkUiRegistry("// export const UI_PLUGINS: readonly DarpanUiPlugin[] = [];"),
    ).toHaveLength(1);
  });
  it("flags extra files under src/extensions but not index.ts or ui.ts", () => {
    expect(checkPaths(["src/extensions/index.ts", "src/extensions/ui.ts"])).toEqual([]);
    expect(checkPaths(["src/extensions/x.ts", "src/extensions/a/b.ts"])).toHaveLength(2);
  });
});
