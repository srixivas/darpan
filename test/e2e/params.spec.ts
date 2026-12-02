import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  openTarget,
  pageResult,
  selectItem,
  setToggle,
  startFetch,
  waitUntilPausing,
} from "./intercept-helpers";
import { openSurface } from "./surfaces-helpers";

test("History: inspect query & JSON params in Request & Response Params tab, filter, copy, and jump to raw", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  const jwt = "eyJhbGciOiJub25lIn0.e30.sig";
  await target.evaluate(
    ([tok]) =>
      fetch(`/echo?page=1&token=${tok}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ item: "widget", count: 2 }),
      }),
    [jwt],
  );

  const row = historyRow(ui, `/echo?page=1&token=${jwt}`);
  await expect(row).toHaveCount(1);
  await row.click();

  const reqPane = ui.getByTestId("detail-request");
  await reqPane.getByTestId("view-params").click();
  await expect(reqPane.getByTestId("view-params")).toHaveAttribute("aria-pressed", "true");
  await expect(reqPane.getByTestId("param-row")).toHaveCount(4);

  const tokenRow = reqPane.locator('[data-param-id="query:1"]');
  await expect(tokenRow.getByTestId("param-badge")).toContainText(["jwt"]);

  // Filter rows and clear.
  await reqPane.getByTestId("params-filter").fill("item");
  await expect(reqPane.getByTestId("param-row")).toHaveCount(1);
  await expect(reqPane.getByTestId("param-row").first()).toContainText("widget");
  await reqPane.getByTestId("params-filter").fill("");
  await expect(reqPane.getByTestId("param-row")).toHaveCount(4);

  // Sort by Name and restore Order.
  await reqPane.getByTestId("params-sort").selectOption("name");
  await expect(reqPane.getByTestId("param-row").first()).toContainText("count");
  await reqPane.getByTestId("params-sort").selectOption("order");
  await expect(reqPane.getByTestId("param-row").first()).toContainText("page");

  // Copy name, value, and row.
  const itemRow = reqPane.locator('[data-param-id="json:0"]');
  await itemRow.getByTestId("param-copy-name").click();
  await expect.poll(() => ui.evaluate(() => navigator.clipboard.readText())).toBe("item");
  await itemRow.getByTestId("param-copy-value").click();
  await expect.poll(() => ui.evaluate(() => navigator.clipboard.readText())).toBe("widget");
  await itemRow.getByTestId("param-copy-row").click();
  await expect
    .poll(() => ui.evaluate(() => navigator.clipboard.readText()))
    .toBe("json\titem\twidget");

  // Jump to Raw view via explicit Raw button and highlight span.
  await itemRow.getByTestId("param-jump-raw").click();
  await expect(reqPane.getByTestId("view-raw")).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => ui.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toContain("widget");

  // Response Params tab.
  const resPane = ui.getByTestId("detail-response");
  await resPane.getByTestId("view-params").click();
  await expect(resPane.getByTestId("view-params")).toHaveAttribute("aria-pressed", "true");
  await expect(resPane.getByTestId("param-row").filter({ hasText: "method" })).toContainText(
    "POST",
  );
  await expect(resPane.getByTestId("param-row").filter({ hasText: "bodyBase64" })).toContainText(
    "base64",
  );
});

test("Intercept: edit query & form params in Params tab, verify Raw sync, Forward to server", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
  await waitUntilPausing(ui, target);
  server.reset();

  await startFetch(target, "formEdit", "/echo?q=old", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "user=alice&role=guest",
  });
  await selectItem(ui, "q=old");

  await ui.getByTestId("intercept-view-params").click();
  await expect(ui.getByTestId("intercept-view-params")).toHaveAttribute("aria-pressed", "true");

  const queryRow = ui.locator('[data-param-id="query:0"]');
  await queryRow.getByTestId("param-value-input").fill("hello world");

  const roleRow = ui.locator('[data-param-id="form:1"]');
  await roleRow.getByTestId("param-value-input").fill("super admin");
  // Reorder form params (move role above user).
  await roleRow.getByTestId("param-move-up").click();
  await expect(ui.locator('[data-param-id="form:0"]')).toContainText("super+admin");

  // Switch back to Raw to verify two-way sync.
  await ui.getByTestId("intercept-view-raw").click();
  await expect(ui.getByTestId("raw-editor")).toContainText("POST /echo?q=hello%20world");
  await expect(ui.getByTestId("raw-editor")).toContainText("role=super+admin&user=alice");
  await expect(ui.getByTestId("intercept-detail").locator(".marker")).toHaveText("edited");

  await ui.getByTestId("forward-button").click();
  await pageResult(target, "formEdit");

  const hits = server.received.filter((r) => r.method === "POST" && r.path.startsWith("/echo"));
  expect(hits).toHaveLength(1);
  expect(hits[0]?.path).toBe("/echo?q=hello%20world");
  expect(hits[0]?.body.toString("utf8")).toBe("role=super+admin&user=alice");
});

test("Repeater: edit JSON param, add query param, surface invalid edit error, send, and inspect response in Params", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  await target.evaluate(() =>
    fetch("/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "alpha", count: 1 }),
    }),
  );

  const row = historyRow(ui, "/echo");
  await expect(row).toHaveCount(1);
  await row.click();
  await ui.getByTestId("send-to-repeater").click();

  const reqPane = ui.getByTestId("repeater-request");
  await reqPane.getByTestId("repeater-req-view-params").click();
  await expect(reqPane.getByTestId("repeater-req-view-params")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Invalid numeric edit surfaces inline alert without losing input.
  const countRow = reqPane.locator('[data-param-id="json:1"]');
  await countRow.getByTestId("param-value-input").fill("not-a-num");
  await expect(reqPane.getByTestId("params-error")).toBeVisible();
  await expect(reqPane.getByTestId("params-error")).toHaveAttribute("role", "alert");

  // Fix numeric edit.
  await countRow.getByTestId("param-value-input").fill("7");
  await expect(reqPane.getByTestId("params-error")).toHaveCount(0);

  // Add query param.
  await reqPane.getByTestId("params-add-toggle").click();
  await reqPane.getByTestId("params-add-location").selectOption("query");
  await reqPane.getByTestId("params-add-name").fill("mode");
  await reqPane.getByTestId("params-add-value").fill("fast test");
  await reqPane.getByTestId("params-add-encoding").selectOption("percent");
  await reqPane.getByTestId("params-add-submit").click();

  await expect(reqPane.locator('[data-param-id="query:0"]')).toContainText("fast%20test");

  // Add and remove a temporary query param.
  await reqPane.getByTestId("params-add-toggle").click();
  await reqPane.getByTestId("params-add-location").selectOption("query");
  await reqPane.getByTestId("params-add-name").fill("tmp");
  await reqPane.getByTestId("params-add-value").fill("1");
  await reqPane.getByTestId("params-add-submit").click();
  const tmpRow = reqPane.locator('[data-param-id="query:1"]');
  await expect(tmpRow).toContainText("1");
  await tmpRow.getByTestId("param-remove").click();
  await expect(reqPane.locator('[data-param-id="query:1"]')).toHaveCount(0);

  // Verify Raw view reflects both edits, then send.
  await reqPane.getByTestId("repeater-req-view-raw").click();
  await expect(ui.getByTestId("repeater-request-editor")).toContainText(
    "POST /echo?mode=fast%20test",
  );
  await expect(ui.getByTestId("repeater-request-editor")).toContainText('"count":7');

  server.reset();
  await ui.getByTestId("repeater-send").click();

  const resPane = ui.getByTestId("repeater-response");
  await expect(resPane).toContainText("200");
  const hits = server.received.filter((r) => r.method === "POST" && r.path.startsWith("/echo"));
  expect(hits).toHaveLength(1);
  expect(hits[0]?.path).toBe("/echo?mode=fast%20test");
  expect(JSON.parse(hits[0]?.body.toString("utf8") ?? "{}")).toEqual({
    name: "alpha",
    count: 7,
  });

  await resPane.getByTestId("view-params").click();
  await expect(resPane.getByTestId("view-params")).toHaveAttribute("aria-pressed", "true");
  await expect(resPane.getByTestId("param-row").filter({ hasText: "path" })).toContainText(
    "/echo?mode=fast%20test",
  );
});

test("Narrow layout collapses Params table to Name/Value with expandable details", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const panel = await openSurface(context, extensionId, "sidepanel");
  await target.bringToFront();

  await expect(panel.getByTestId("layout-narrow")).toBeVisible();
  await panel.getByTestId("attach-this-tab").click();
  await expect(panel.getByTestId("session-status")).toContainText("attached:");

  await target.evaluate(() => fetch("/echo?narrow=yes"));
  const row = panel.getByTestId("history-row").filter({ hasText: "/echo?narrow=yes" });
  await expect(row).toHaveCount(1);
  await row.click();

  const drawer = panel.getByTestId("detail-drawer");
  await expect(drawer).toBeVisible();
  const reqPane = drawer.getByTestId("detail-request");
  await reqPane.getByTestId("view-params").click();

  await expect(reqPane.getByTestId("param-raw").first()).not.toBeVisible();
  await expect(reqPane.getByTestId("param-expand").first()).toBeVisible();
  await reqPane.getByTestId("param-expand").first().click();
  await expect(reqPane.getByTestId("param-row-details")).toContainText("query");
  await expect(reqPane.getByTestId("param-row-details")).toContainText("yes");
});
