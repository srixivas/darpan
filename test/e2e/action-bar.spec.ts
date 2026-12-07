import { test, expect, attachTo, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  openTarget,
  selectItem,
  startFetch,
} from "./intercept-helpers";

test("ActionBar groups actions in canonical order with Danger pinned right and supports roving tabindex", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 1280, height: 720 });
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "one", "/echo?ab=1");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  await selectItem(ui, "ab=1");

  const bar = ui.getByTestId("item-actions");
  await expect(bar).toHaveAttribute("role", "toolbar");
  await expect(bar).toHaveAttribute("data-mode", "wide");

  const groups = await bar
    .locator(":scope > .action-bar-main > .action-group, :scope > .action-group")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-group")));
  expect(groups).toEqual(["Send", "Copy", "Danger"]);

  // Danger group is pinned to the right of Send and Copy.
  const sendBox = await bar.locator('[data-group="Send"]').boundingBox();
  const dangerBox = await bar.locator('[data-group="Danger"]').boundingBox();
  if (!sendBox || !dangerBox) throw new Error("missing group boxes");
  expect(dangerBox.x).toBeGreaterThan(sendBox.x + sendBox.width);

  // Roving tabindex moves focus between enabled toolbar buttons with ArrowRight/ArrowLeft/Home/End.
  const forwardBtn = bar.getByTestId("forward-button");
  await forwardBtn.focus();
  await expect(forwardBtn).toBeFocused();
  await ui.keyboard.press("ArrowRight");
  const focusedAfterRight = await ui.evaluate(
    () => document.activeElement?.getAttribute("data-testid") ?? "",
  );
  expect(focusedAfterRight).not.toBe("forward-button");
  expect(focusedAfterRight.length).toBeGreaterThan(0);

  await ui.keyboard.press("End");
  await expect(bar.getByTestId("drop-button")).toBeFocused();
  await ui.keyboard.press("Home");
  await expect(forwardBtn).toBeFocused();
});

test("ActionBar collapses secondary actions into grouped More menu at narrow sidepanel width", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 380, height: 720 });
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "narrow", "/echo?ab=narrow");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  await selectItem(ui, "ab=narrow");

  const bar = ui.getByTestId("item-actions");
  await expect(bar).toHaveAttribute("data-mode", "narrow");

  // Single compact row: never wraps into 3-4 rows.
  const barBox = await bar.boundingBox();
  if (!barBox) throw new Error("missing narrow action bar box");
  expect(barBox.height).toBeLessThanOrEqual(52);

  // Primary (Forward) and Danger (Drop) stay visible alongside More.
  await expect(bar.getByTestId("forward-button")).toBeVisible();
  await expect(bar.getByTestId("drop-button")).toBeVisible();
  const more = bar.getByTestId("action-bar-more");
  await expect(more).toBeVisible();

  // Opening More reveals grouped overflow menu with headings and paired controls.
  await more.click();
  const menu = bar.getByTestId("action-bar-overflow-menu");
  await expect(menu).toBeVisible();
  const headings = await menu.locator(".action-overflow-heading").allTextContents();
  expect(headings).toContain("Copy");
  await expect(menu.getByTestId("copy-curl-button")).toBeVisible();
  await expect(menu.getByTestId("copy-llm-button")).toBeVisible();
  await expect(menu.getByTestId("curl-secrets")).toBeVisible();

  // Escape closes the menu and restores focus to More.
  await ui.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
});

test("Intercept queue ActionBar un-cramps at side-panel width and opens an unclipped fixed overflow menu", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 380, height: 720 });
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  const bar = ui.getByTestId("queue-bulk-actions");
  await expect(bar).toHaveAttribute("data-mode", "narrow");

  const forwardAll = bar.getByTestId("forward-all-button");
  const more = bar.getByTestId("action-bar-more");
  await expect(forwardAll).toBeVisible();
  await expect(more).toBeVisible();

  // Disabled Forward all uses the sunken dashed disabled border.
  const disabledBorder = await forwardAll.evaluate((el) => getComputedStyle(el).borderTopStyle);
  expect(disabledBorder).toBe("dashed");

  // Only Forward all and More are inline; danger bulk actions move into overflow.
  const forwardBox = await forwardAll.boundingBox();
  const moreBox = await more.boundingBox();
  if (!forwardBox || !moreBox) throw new Error("missing queue ActionBar button boxes");
  expect(forwardBox.x).toBeGreaterThanOrEqual(0);
  expect(forwardBox.x + forwardBox.width).toBeLessThanOrEqual(moreBox.x);
  expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(380);

  // Opening More shows a viewport-fixed menu that is not clipped by .queue or .queue-actions.
  await more.click();
  const menu = bar.getByTestId("action-bar-overflow-menu");
  await expect(menu).toBeVisible();
  const menuBox = await menu.boundingBox();
  if (!menuBox) throw new Error("missing queue overflow menu box");
  expect(menuBox.height).toBeGreaterThan(60);
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.y).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(380);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(720);

  const headings = await menu.locator(".action-overflow-heading").allTextContents();
  expect(headings).toEqual(["Send", "Danger"]);

  for (const id of ["forward-selected-button", "drop-selected-button"]) {
    const item = menu.getByTestId(id);
    await expect(item).toBeVisible();
    const b = await item.boundingBox();
    if (!b) throw new Error(`missing overflow item box for ${id}`);
    expect(b.width).toBeGreaterThan(0);
    expect(b.height).toBeGreaterThan(0);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(380);
    expect(b.y + b.height).toBeLessThanOrEqual(720);
  }

  await ui.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
});

test("Disabled actions keep full opacity, dashed border, title and aria-describedby reason", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  // Forward selected is disabled when nothing is ticked.
  const btn = ui.getByTestId("forward-selected-button");
  await expect(btn).toBeVisible();
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveAttribute("title", "Tick items first");

  const describedText = await btn.evaluate((el) => {
    const id = el.getAttribute("aria-describedby");
    return id ? (document.getElementById(id)?.textContent ?? "") : "";
  });
  expect(describedText).toBe("Tick items first");

  const style = await btn.evaluate((el) => {
    const s = getComputedStyle(el);
    return { opacity: s.opacity, borderStyle: s.borderTopStyle };
  });
  expect(style.opacity).toBe("1");
  expect(style.borderStyle).toBe("dashed");
});

test("History detail and Repeater render grouped ActionBars with paired copy controls", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.reload();
  await historyRow(ui, "/page").click();

  const detailBar = ui.getByTestId("history-detail-actions");
  await expect(detailBar).toHaveAttribute("role", "toolbar");
  await expect(detailBar.getByTestId("send-to-repeater")).toBeVisible();
  await expect(detailBar.getByTestId("copy-curl-button")).toBeVisible();
  await expect(detailBar.getByTestId("copy-llm-button")).toHaveAttribute("data-variant", "ai");
  await expect(detailBar.getByTestId("curl-secrets")).toBeVisible();

  await detailBar.getByTestId("send-to-repeater").click();
  const repBar = ui.getByTestId("repeater-controls");
  await expect(repBar).toHaveAttribute("role", "toolbar");
  await expect(repBar.getByTestId("repeater-send")).toHaveAttribute("data-variant", "primary");
  await expect(repBar.getByTestId("repeater-follow-redirects")).toBeVisible();
  await expect(repBar.getByTestId("copy-llm-button")).toHaveAttribute("data-variant", "ai");
});
