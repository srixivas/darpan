import { defineConfig } from "@playwright/test";

// Separate from playwright.config.ts so the scripted demo never runs in `npm run test:e2e` or CI.
export default defineConfig({
  testDir: "test/demo",
  timeout: 240_000,
  workers: 1,
  reporter: "list",
});
