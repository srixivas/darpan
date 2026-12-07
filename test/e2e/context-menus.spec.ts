import { test, expect, attachTo, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  openTarget,
  pageResult,
  selectItem,
  startFetch,
} from "./intercept-helpers";

test("History row context menu acts on unselected row without hijacking selection and supports Tab/type-ahead", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() =>
    Promise.all([
      fetch("/json?ctx=first").then((r) => r.text()),
      fetch("/json?ctx=second").then((r) => r.text()),
    ]),
  );

  const rowFirst = historyRow(ui, "/json?ctx=first");
  const rowSecond = historyRow(ui, "/json?ctx=second");
  await rowFirst.click();
  await expect(rowFirst).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("detail-url")).toContainText("/json?ctx=first");

  // Right-click unselected rowSecond: selection stays on rowFirst.
  await rowSecond.click({ button: "right" });
  const menu = ui.getByTestId("history-context-menu");
  await expect(menu).toBeVisible();
  await expect(rowFirst).toHaveAttribute("aria-selected", "true");
  await expect(rowSecond).toHaveAttribute("aria-selected", "false");
  await expect(ui.getByTestId("detail-url")).toContainText("/json?ctx=first");

  // Grouped headings match canonical ActionBar order.
  const groups = await menu
    .locator("[role='group']")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(groups).toEqual(["Send", "Copy"]);

  // Type-ahead jumps to Copy as curl, Tab closes and restores focus to rowSecond cell.
  await ui.keyboard.press("c");
  await expect(menu.getByTestId("copy-curl-button")).toBeFocused();
  await ui.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(rowSecond.locator("[tabindex]").first()).toBeFocused();

  // Right-click unselected rowSecond and Send to Repeater acts on rowSecond (not rowFirst).
  await rowSecond.click({ button: "right" });
  await menu.getByTestId("history-context-repeater").click();
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("GET /json?ctx=second");
});

test("Intercept queue context menu forwards unselected item and Shift+F10 drops selected item", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await startFetch(target, "one", "/echo?qctx=1");
  await startFetch(target, "two", "/echo?qctx=2");
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);

  await selectItem(ui, "qctx=1");
  const itemOne = ui.getByTestId("queue-item").filter({ hasText: "qctx=1" });
  const itemTwo = ui.getByTestId("queue-item").filter({ hasText: "qctx=2" });
  await expect(itemOne).toHaveAttribute("aria-selected", "true");

  // Right-click unselected itemTwo and forward it: itemTwo reaches test server while itemOne stays paused.
  await itemTwo.click({ button: "right" });
  const menu = ui.getByTestId("intercept-queue-context-menu");
  await expect(menu).toBeVisible();
  await expect(itemOne).toHaveAttribute("aria-selected", "true");
  await menu.getByTestId("forward-button").click();

  expect(await pageResult(target, "two")).toMatchObject({ ok: true });
  expect(server.received.some((r) => r.path === "/echo?qctx=2")).toBe(true);
  await expect(itemOne).toHaveCount(1);
  await expect(itemTwo).toHaveCount(0);

  // Keyboard Shift+F10 on the queue listbox opens context menu for itemOne and Drop drops it.
  const listbox = ui.locator(".queue-list");
  await listbox.focus();
  await ui.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await menu.getByTestId("drop-button").click();
  expect(await pageResult(target, "one")).toMatchObject({ ok: false });
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("Detail panes open ActionMenu on non-selected area while preserving CodeMirror convert-menu on selection", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() =>
    fetch("/echo?detail=ctx", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "aGVsbG8=",
    }).then((r) => r.text()),
  );

  await historyRow(ui, "/echo?detail=ctx").click();
  const reqPane = ui.getByTestId("detail-request");
  await reqPane.getByTestId("view-raw").click();
  await expect(reqPane).toContainText("aGVsbG8=");

  // Right-clicking non-selected detail header area opens history-detail ActionMenu.
  await reqPane.locator(".pane-bar").click({ button: "right" });
  const detailMenu = ui.getByTestId("history-detail-context-menu");
  await expect(detailMenu).toBeVisible();
  await expect(detailMenu.getByTestId("copy-url-button")).toBeVisible();
  await ui.keyboard.press("Escape");
  await expect(detailMenu).toHaveCount(0);

  // Selecting text in the Raw CodeMirror viewer opens convert-menu (NOT ActionMenu).
  const editor = reqPane.locator(".cm-content");
  await editor.click();
  await ui.evaluate(() => {
    const content = document.querySelector('[data-testid="detail-request"] .cm-content');
    if (!content) throw new Error("missing cm-content");
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const idx = (node.textContent ?? "").indexOf("aGVsbG8=");
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + "aGVsbG8=".length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        return;
      }
    }
    throw new Error("aGVsbG8= not found");
  });
  await ui.keyboard.press("Shift+F10");
  await expect(ui.locator(".convert-menu")).toBeVisible();
  await expect(ui.getByTestId("history-detail-context-menu")).toHaveCount(0);
  await ui.keyboard.press("Escape");
});

test("Repeater sub-tab context menu supports Duplicate, Rename via Shift+F10, and Close", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?rep=tab").then((r) => r.text()));
  await historyRow(ui, "/json?rep=tab").click();
  await ui.getByTestId("send-to-repeater").click();
  await expect(ui.getByTestId("repeater-subtab")).toHaveCount(1);

  // Right-click subtab -> Duplicate
  const firstTab = ui.getByTestId("repeater-subtab").first();
  await firstTab.click({ button: "right" });
  const tabMenu = ui.getByTestId("repeater-tab-context-menu");
  await expect(tabMenu).toBeVisible();
  await tabMenu.getByTestId("repeater-tab-duplicate").click();
  await expect(ui.getByTestId("repeater-subtab")).toHaveCount(2);

  // Shift+F10 on second tab -> Rename
  const secondTabBtn = ui.getByTestId("repeater-subtab").nth(1).locator('[role="tab"]');
  await secondTabBtn.focus();
  await ui.keyboard.press("Shift+F10");
  await expect(tabMenu).toBeVisible();
  await tabMenu.getByTestId("repeater-tab-rename").click();
  const renameInput = ui.getByTestId("repeater-rename-input");
  await expect(renameInput).toBeFocused();
  await renameInput.fill("Custom Copy");
  await ui.keyboard.press("Enter");
  await expect(ui.getByTestId("repeater-subtab").nth(1)).toContainText("Custom Copy");

  // Right-click second tab -> Close
  await ui.getByTestId("repeater-subtab").nth(1).click({ button: "right" });
  await tabMenu.getByTestId("repeater-tab-close").click();
  await expect(ui.getByTestId("repeater-subtab")).toHaveCount(1);
});

test("Popup recent row context menu opens on right-click and Shift+F10 and clamps inside popup", async ({
  context,
  server,
  openUi,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?popup=ctx").then((r) => r.text()));
  await expect(historyRow(ui, "/json?popup=ctx")).toHaveCount(1);

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 500 });
  await popup.goto(`chrome-extension://${extensionId}/src/ui/popup.html`);

  const row = popup.getByTestId("popup-recent-item").filter({ hasText: "/json?popup=ctx" });
  await expect(row).toBeVisible();

  await row.click({ button: "right", position: { x: 320, y: 10 } });
  const menu = popup.getByTestId("popup-recent-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId("popup-context-repeater")).toBeVisible();
  await expect(menu.getByTestId("copy-url-button")).toBeVisible();
  await expect(menu.getByTestId("popup-context-inspect")).toBeVisible();

  const box = await menu.boundingBox();
  if (!box) throw new Error("missing popup context menu box");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(380);
  expect(box.y + box.height).toBeLessThanOrEqual(500);

  await popup.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await row.locator(".popup-recent-main").focus();
  await popup.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await popup.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
});
