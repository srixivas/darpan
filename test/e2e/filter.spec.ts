import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";

async function seed(ui: Page, target: Page): Promise<void> {
  await attachTo(ui, target);
  await target.evaluate(async () => {
    await fetch("/json?a=1");
    await fetch("/echo", { method: "POST", body: "x" });
    await fetch("/binary");
    await fetch("/missing-route");
    await fetch("/cookie");
  });
  await expect(historyRow(ui, "/binary")).toHaveCount(1);
  await expect(historyRow(ui, "/missing-route")).toHaveCount(1);
  await expect(historyRow(ui, "/cookie")).toHaveCount(1);
}

test("a typed query narrows History and an invalid one keeps the table", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await seed(ui, target);
  const rows = ui.getByTestId("history-row");
  const input = ui.getByTestId("filter-input");

  await input.fill("method:POST path:/echo");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/echo")).toHaveCount(1);
  await expect(ui.getByTestId("filter-count")).toContainText(/showing 1 of \d+/);

  await input.fill("-method:POST has:params");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/json?a=1")).toHaveCount(1);

  await input.fill("status:4xx");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/missing-route")).toHaveCount(1);

  // Malformed: error shows, the previous result stays.
  await input.fill('status:4xx "oops');
  await expect(ui.getByTestId("filter-error")).toContainText("Unterminated quote");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/missing-route")).toHaveCount(1);

  await input.fill("");
  await expect(ui.getByTestId("filter-error")).toHaveCount(0);
  await expect(rows.nth(3)).toBeVisible();
});

test("has:cookie, has:body and the re: marker use captured data", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await seed(ui, target);
  const rows = ui.getByTestId("history-row");
  const input = ui.getByTestId("filter-input");

  await input.fill("has:cookie");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/cookie")).toHaveCount(1);

  await input.fill("method:POST has:body");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/echo")).toHaveCount(1);

  // A slash-wrapped word is text; the regex needs the marker.
  await input.fill("/echo/");
  await expect(ui.getByText("No requests match the filter.")).toBeVisible();
  await input.fill("re:echo$");
  await expect(rows).toHaveCount(1);
  await expect(historyRow(ui, "/echo")).toHaveCount(1);
});

test("suggestions complete the term under the caret, not the whole query", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await seed(ui, target);
  const input = ui.getByTestId("filter-input");

  await input.fill("method:POST ho");
  await expect(ui.getByRole("option", { name: "host:" })).toBeVisible();
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("method:POST host:");

  await input.fill("ho method:POST");
  await input.press("Home");
  await input.press("ArrowRight");
  await input.press("ArrowRight");
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("host: method:POST");
});

test("detail never shows a request the filter hides", async ({ context, server, openUi }) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await seed(ui, target);

  await historyRow(ui, "/echo").click();
  await expect(ui.getByTestId("detail-url")).toContainText("/echo");
  await ui.getByTestId("filter-input").fill("status:4xx");
  await expect(ui.getByTestId("detail-hidden")).toBeVisible();
  await expect(ui.getByTestId("detail-url")).toHaveCount(0);
  await ui.getByTestId("filter-input").fill("");
  await expect(ui.getByTestId("detail-url")).toContainText("/echo");
});

test("presets apply and saved presets persist across reloads", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await seed(ui, target);

  await ui.getByTestId("filter-presets").selectOption("Errors");
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:4xx,5xx OR is:failed");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);

  await ui.getByTestId("filter-input").fill("method:POST");
  await ui.getByTestId("preset-name").fill("My posts");
  await ui.getByTestId("preset-save").click();
  await expect(
    ui.getByTestId("filter-presets").locator("option", { hasText: "My posts" }),
  ).toHaveCount(1);

  const again = await openUi();
  await again.getByTestId("tab-history").click();
  await expect(
    again.getByTestId("filter-presets").locator("option", { hasText: "My posts" }),
  ).toHaveCount(1);
  await again.getByTestId("filter-presets").selectOption("My posts");
  await expect(again.getByTestId("filter-input")).toHaveValue("method:POST");
});
