import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: ["dist", "coverage", "playwright-report", "test-results", ".plans", ".superpowers"],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  prettier,
  {
    files: ["src/shared/**/*.ts"],
    rules: {
      "no-restricted-globals": ["error", "chrome", "document", "window"],
      "no-restricted-imports": ["error", { patterns: ["preact", "preact/*", "@preact/*"] }],
    },
  },
);
