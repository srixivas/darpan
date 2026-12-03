import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  openTarget,
  queueItem,
  selectItem,
} from "./intercept-helpers";

test("History displays script and parser initiators with source copy", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  await target.goto(`${server.url}/initiator-test`);
  await target.locator("#btn-fetch").click();

  await expect(historyRow(ui, "/echo?from=named")).toHaveCount(1);
  await historyRow(ui, "/echo?from=named").click();

  await expect(ui.getByTestId("initiator-line")).toContainText("Script: triggerNamedFetch");
  await expect(ui.getByTestId("initiator-source")).toContainText("/initiator-app.js:");
  await expect(ui.getByTestId("initiator-gesture")).toHaveText("Browser reported a user gesture");

  await ui.getByTestId("initiator-copy").click();
  await expect(ui.getByTestId("initiator-copy")).toHaveText("Copied");
  await ui.bringToFront();
  const copied = await ui.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("/initiator-app.js:");

  await expect(historyRow(ui, "/initiator-app.js")).toHaveCount(1);
  await historyRow(ui, "/initiator-app.js").click();

  await expect(ui.getByTestId("initiator-line")).toContainText("Parser");
  await expect(ui.getByTestId("initiator-gesture")).toHaveCount(0);
});

test("Intercept ItemPanel displays initiator details before forwarding", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/initiator-test`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await target.locator("#btn-fetch").click();
  await selectItem(ui, "/echo?from=named");

  await expect(ui.getByTestId("initiator-line")).toContainText("Script: triggerNamedFetch");
  await expect(ui.getByTestId("initiator-source")).toContainText("/initiator-app.js:");
  await expect(ui.getByTestId("initiator-gesture")).toHaveText("Browser reported a user gesture");

  await ui.getByTestId("forward-button").click();
  await expect(queueItem(ui, "/echo?from=named")).toHaveCount(0);

  await ui.getByTestId("tab-history").click();
  await expect(historyRow(ui, "/echo?from=named")).toHaveCount(1);
});
