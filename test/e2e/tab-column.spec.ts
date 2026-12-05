import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";

async function capture(ui: Page, target: Page, title: string, path: string): Promise<void> {
  await target.evaluate((t) => (document.title = t), title);
  await attachTo(ui, target);
  await target.evaluate(async (p) => void (await fetch(p)), path);
  await expect(historyRow(ui, path)).toHaveCount(1);
}

test("entries name their tab and attach, tab: and ctx: filter, and the Tab column hides", async ({
  context,
  server,
  openUi,
}) => {
  const tabA = await context.newPage();
  await tabA.goto(`${server.url}/json?page=a`);
  const tabB = await context.newPage();
  await tabB.goto(`${server.url}/json?page=b`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 1700, height: 900 });

  await capture(ui, tabA, "Alpha Console", "/json?from=a");
  await ui.getByTestId("detach-button").click();
  await expect(ui.getByTestId("session-status")).toContainText("detached");
  await capture(ui, tabB, "Beta Portal", "/json?from=b");

  const rowA = historyRow(ui, "/json?from=a");
  const rowB = historyRow(ui, "/json?from=b");
  await expect(rowA.locator(".c-tab")).toContainText("Alpha Console");
  await expect(rowB.locator(".c-tab")).toContainText("Beta Portal");
  // Same page context, but two separate attaches.
  await expect(rowA.locator(".c-tab")).toHaveAttribute(
    "title",
    /\(attach 1\), page title when the request was made: Alpha Console/,
  );
  await expect(rowB.locator(".c-tab")).toHaveAttribute(
    "title",
    /\(attach 2\), page title when the request was made: Beta Portal/,
  );
  await expect(rowA.locator(".c-tab")).not.toHaveText(/^\s*$/);

  const input = ui.getByTestId("filter-input");
  await input.fill("tab:beta");
  await expect(rowB).toHaveCount(1);
  await expect(rowA).toHaveCount(0);
  await input.fill("-tab:beta");
  await expect(rowA).toHaveCount(1);
  await expect(rowB).toHaveCount(0);

  await input.fill("ctx:page");
  await expect(rowA).toHaveCount(1);
  await expect(rowB).toHaveCount(1);
  // Bare digits are a tab id, never a title match.
  await input.fill("tab:99999999");
  await expect(ui.getByTestId("history-row")).toHaveCount(0);
  await input.fill("ctx:worker");
  await expect(ui.getByTestId("history-row")).toHaveCount(0);
  await input.fill("");

  // The column drops out of narrow panes by itself.
  const cell = rowA.locator(".c-tab");
  await expect(cell).toBeVisible();
  await ui.setViewportSize({ width: 1000, height: 900 });
  await expect(cell).toBeHidden();
  await expect(ui.getByTestId("tab-column-toggle")).toBeDisabled();
  await ui.setViewportSize({ width: 1700, height: 900 });
  await expect(cell).toBeVisible();
  await expect(ui.getByTestId("tab-column-toggle")).toBeEnabled();

  // The user can hide it, and the choice survives a reload.
  await ui.getByTestId("tab-column-toggle").uncheck();
  await expect(cell).toBeHidden();
  await ui.reload();
  await ui.getByTestId("tab-history").click();
  await expect(ui.getByTestId("tab-column-toggle")).not.toBeChecked();
  await ui.getByTestId("tab-column-toggle").check();
});
