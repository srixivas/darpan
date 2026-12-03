import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  // Each test launches its own Chromium with the extension; that launch counts against the test
  // timeout, so a loaded machine needs more than the 30 s default (a slow start, not a hang).
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { trace: "retain-on-failure" },
});
