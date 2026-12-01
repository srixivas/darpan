import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: [
      "src/**/*.test.ts",
      "test/server/**/*.test.ts",
      "test/scripts/**/*.test.ts",
      "test/theme/**/*.test.ts",
    ],
    environment: "node",
  },
});
