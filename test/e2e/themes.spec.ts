import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";
import { openSurface } from "./surfaces-helpers";

const theme = (page: Page) => page.locator("html").getAttribute("data-theme");
const editorBackground = (page: Page) =>
  page
    .locator(".cm-editor")
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);

async function pick(page: Page, id: string): Promise<void> {
  await page.getByTestId("tab-settings").click();
  await page.getByTestId(`setting-theme-${id}`).check({ force: true });
}

test("theme choice recolours the dashboard, an open side panel and the editors, and persists", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  const side = await openSurface(context, extensionId, "sidepanel");
  await ui.bringToFront();
  await expect.poll(() => theme(ui)).toBe("darpan-dark");

  await attachTo(ui, target);
  await target.reload();
  await historyRow(ui, "/page").click();
  await expect(ui.locator(".cm-editor").first()).toBeVisible();
  const before = await editorBackground(ui);

  await pick(ui, "light");
  await expect.poll(() => theme(ui)).toBe("light");
  await expect.poll(() => theme(side)).toBe("light");
  await ui.getByTestId("tab-history").click();
  await expect.poll(() => editorBackground(ui)).not.toBe(before);

  await ui.reload();
  await expect.poll(() => theme(ui)).toBe("light");
  await pick(ui, "dracula");
  await expect.poll(() => theme(side)).toBe("dracula");
  const reopened = await openUi();
  await expect.poll(() => theme(reopened)).toBe("dracula");
});

test("follow system honours prefers-color-scheme", async ({ openUi }) => {
  const ui = await openUi();
  await pick(ui, "system");
  await ui.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(ui)).toBe("light");
  await ui.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => theme(ui)).toBe("darpan-dark");
  await ui.reload();
  await ui.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(ui)).toBe("light");
  await ui.getByTestId("tab-settings").click();
  await expect(ui.getByTestId("setting-theme-system")).toBeChecked();
});
