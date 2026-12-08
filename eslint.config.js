import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "dist-e2e",
      "coverage",
      "playwright-report",
      "test-results",
      ".plans",
      ".superpowers",
      ".claude/worktrees",
      ".worktrees",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  prettier,
  {
    files: ["test/server/static/sw.js"],
    languageOptions: { globals: { self: "readonly", fetch: "readonly" } },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly" } },
  },
  {
    files: ["public/theme-boot.js"],
    languageOptions: {
      globals: { document: "readonly", localStorage: "readonly", matchMedia: "readonly" },
    },
  },
  {
    files: ["src/shared/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        "chrome",
        "document",
        "window",
        "self",
        "navigator",
        "globalThis",
        "fetch",
        "localStorage",
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            "preact",
            "preact/*",
            "@preact/*",
            "**/ui/**",
            "**/background/**",
            "**/store/**",
          ],
        },
      ],
    },
  },
);
