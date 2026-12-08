import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: {
    alias: {
      "@darpan-extensions": resolve(import.meta.dirname, "src/extensions/index.ts"),
      "@darpan-extensions-ui": resolve(import.meta.dirname, "src/extensions/ui.ts"),
    },
  },
  test: {
    include: [
      "src/**/*.test.ts",
      "plugins/**/*.test.ts",
      "test/server/**/*.test.ts",
      "test/scripts/**/*.test.ts",
      "test/theme/**/*.test.ts",
    ],
    environment: "node",
  },
});
