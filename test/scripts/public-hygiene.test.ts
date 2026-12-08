import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AI_PROVIDER_ORIGINS,
  PERMISSIONS,
  checkBackgroundImports,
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
  it("flags offensive vocabulary in the public plugin too", () => {
    expect(checkText("plugins/ai-assist/presets.ts", "fuzz this")).toHaveLength(1);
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
  it("allows exactly plugins/ai-assist/ and no other plugin directory", () => {
    expect(checkPaths(["plugins/ai-assist/index.tsx", "plugins/ai-assist/a/b.ts"])).toEqual([]);
    expect(
      checkPaths([
        "plugins/other/index.ts",
        "plugins/ai-assist-extra/x.ts",
        "plugins/ai-assist",
        "plugins/x.ts",
      ]),
    ).toHaveLength(4);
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
    expect(checkManifest({ ...ok, optional_permissions: ["cookies"] })).toHaveLength(1);
  });
  it("accepts optional hosts only when they equal the AI provider allowlist", () => {
    expect(AI_PROVIDER_ORIGINS).toHaveLength(6);
    expect(AI_PROVIDER_ORIGINS).toContain("http://localhost/*");
    expect(AI_PROVIDER_ORIGINS).toContain("http://127.0.0.1/*");
    const hosts = [...AI_PROVIDER_ORIGINS].reverse();
    expect(checkManifest({ ...ok, optional_host_permissions: hosts })).toEqual([]);
    const bad = [
      [...AI_PROVIDER_ORIGINS, "https://example.com/*"],
      [...AI_PROVIDER_ORIGINS.filter((o) => !o.includes("localhost")), "http://*/*"],
      [...AI_PROVIDER_ORIGINS, "https://localhost/*"],
      AI_PROVIDER_ORIGINS.slice(1),
      ["<all_urls>"],
      [],
      "https://api.openai.com/*",
    ];
    for (const h of bad) {
      expect(checkManifest({ ...ok, optional_host_permissions: h })).toHaveLength(1);
    }
  });
});

describe("checkBackgroundImports", () => {
  it("flags background code importing the plugin or the UI registry", () => {
    for (const text of [
      'import { aiAssistPlugin } from "../../plugins/ai-assist";',
      'import { UI_PLUGINS } from "../extensions/ui";',
      'import type { DarpanUiPlugin } from "../extensions/ui.ts";',
      'import { UI_PLUGINS } from "@darpan-extensions-ui";',
      'const m = await import("../../plugins/ai-assist/runtime");',
      'import "../../plugins/ai-assist/x";',
    ]) {
      expect(checkBackgroundImports("src/background/x.ts", text)).toHaveLength(1);
    }
  });
  it("resolves relative imports from nested background files", () => {
    const spec = 'import { x } from "../../../plugins/ai-assist/src/gateway/registry";';
    expect(checkBackgroundImports("src/background/intercept/y.ts", spec)).toHaveLength(1);
  });
  it("allows the background registry and files outside src/background", () => {
    expect(
      checkBackgroundImports(
        "src/background/x.ts",
        'import { PLUGINS } from "@darpan-extensions";',
      ),
    ).toEqual([]);
    expect(
      checkBackgroundImports("src/background/x.ts", 'import { a } from "../shared/plugin/types";'),
    ).toEqual([]);
    expect(
      checkBackgroundImports("src/background/index.ts", 'import { h } from "./plugins/host";'),
    ).toEqual([]);
    expect(
      checkBackgroundImports("src/ui/x.ts", 'import { UI_PLUGINS } from "@darpan-extensions-ui";'),
    ).toEqual([]);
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
  it("accepts a UI registry with exactly the AI assist plugin", () => {
    const imp = 'import { aiAssistPlugin } from "../../plugins/ai-assist";';
    const reg = "export const UI_PLUGINS: readonly DarpanUiPlugin[] = [aiAssistPlugin];";
    expect(checkUiRegistry(`${imp}\n/** doc */\n${reg}\n`)).toEqual([]);
    expect(checkUiRegistry(reg)).toHaveLength(1);
    expect(checkUiRegistry(`${imp}\n// ${reg}`)).toHaveLength(1);
    expect(
      checkUiRegistry(
        `${imp}\nimport { b } from "../../plugins/other";\n${reg.replace("aiAssistPlugin]", "aiAssistPlugin, b]")}`,
      ),
    ).toHaveLength(1);
    expect(
      checkUiRegistry(`${imp}\nimport { b } from "../../plugins/other";\n${reg}`),
    ).toHaveLength(1);
    expect(
      checkUiRegistry(`${imp}\nexport const UI_PLUGINS: readonly DarpanUiPlugin[] = [];`),
    ).toHaveLength(1);
  });
  it("flags extra files under src/extensions but not index.ts or ui.ts", () => {
    expect(checkPaths(["src/extensions/index.ts", "src/extensions/ui.ts"])).toEqual([]);
    expect(checkPaths(["src/extensions/x.ts", "src/extensions/a/b.ts"])).toHaveLength(2);
  });
});
