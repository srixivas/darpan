import { test, expect } from "./fixtures";

test("UI connects to the background worker", async ({ openUi }) => {
  const page = await openUi();
  await expect(page.getByTestId("bg-status")).toHaveText("connected v0.0.1");
});

test("tabs are visible and History opens its panel", async ({ openUi }) => {
  const page = await openUi();
  for (const name of ["dashboard", "history", "intercept", "repeater", "settings"]) {
    await expect(page.getByTestId(`tab-${name}`)).toBeVisible();
  }
  await page.getByTestId("tab-history").click();
  await expect(page.locator("main.panel")).toContainText("History");
});

test("test server is reachable from a normal page", async ({ context, server }) => {
  const page = await context.newPage();
  await page.goto(`${server.url}/json`);
  await expect(page.locator("body")).toContainText('"items":[1,2,3]');
});
