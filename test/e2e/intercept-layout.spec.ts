import type { Locator } from "@playwright/test";
import { test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  rewriteEditor,
  selectItem,
  startFetch,
} from "./intercept-helpers";
import { openSurface } from "./surfaces-helpers";

type Box = { x: number; y: number; width: number; height: number };

async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox();
  if (!b) throw new Error("element has no layout box");
  return b;
}

function expectSamePlace(a: Box, b: Box): void {
  expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
}

for (const width of [1100, 420]) {
  test(`Intercept actions stay in place at ${width}px while requests change`, async ({
    context,
    server,
    openUi,
  }) => {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await ui.setViewportSize({ width, height: 720 });
    await attachAndOpenIntercept(ui, target);
    await enableIntercept(ui, target);
    server.reset();

    const bulk = ui.getByTestId("queue-bulk-actions");
    const all = ui.getByTestId("forward-all-button");
    // The side effect is stated in visible text, not only in a tooltip.
    await expect(bulk).toContainText("Stops request interception");
    await expect(ui.getByTestId("intercept-settings")).toBeVisible();
    await expect(all).toBeDisabled();
    const empty = await box(all);

    for (const k of ["one", "two"]) await startFetch(target, k, `/echo?stable=${k}`);
    await expect(ui.getByTestId("queue-item")).toHaveCount(2);
    await selectItem(ui, "stable=one");
    const detail = ui.getByTestId("intercept-detail");
    await expect(detail.getByTestId("forward-button")).toBeVisible();
    await expect(detail.getByTestId("drop-button")).toBeVisible();
    const withTwo = await box(all);
    expectSamePlace(withTwo, empty);
    expect(withTwo.x + withTwo.width).toBeLessThanOrEqual(width);
    // Primary actions are never clipped at the right edge, however narrow the panel is.
    for (const id of ["forward-button", "drop-button"]) {
      const b = await box(ui.getByTestId(id));
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
    }

    const forwardAt = await box(ui.getByTestId("forward-button"));
    const dropAt = await box(ui.getByTestId("drop-button"));

    // Forward releases only the selected item and leaves interception on.
    await ui.getByTestId("forward-button").click();
    await pageResult(target, "one");
    await expect(ui.getByTestId("queue-item")).toHaveCount(1);
    expect(await isPending(target, "two")).toBe(true);
    await expect(ui.getByTestId("intercept-toggle")).toBeChecked();
    expectSamePlace(await box(all), empty);
    await selectItem(ui, "stable=two");
    expectSamePlace(await box(ui.getByTestId("forward-button")), forwardAt);
    expectSamePlace(await box(ui.getByTestId("drop-button")), dropAt);

    // Forward all releases the rest and switches request interception off.
    await all.click();
    await pageResult(target, "two");
    await expect(ui.getByTestId("queue-item")).toHaveCount(0);
    await expect(ui.getByTestId("intercept-toggle")).not.toBeChecked();
    expectSamePlace(await box(all), empty);
    expect(server.received.filter((r) => r.path.startsWith("/echo?stable="))).toHaveLength(2);
  });
}

test("Forward all keeps its place while the draft confirmation shows", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "o", "/echo?layout=draft");
  await selectItem(ui, "layout=draft");
  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan: draft");
    return out;
  });
  const all = ui.getByTestId("forward-all-button");
  const before = await box(all);
  const forward = await box(ui.getByTestId("forward-button"));
  await all.click();
  await expect(ui.getByTestId("bulk-confirm")).toBeVisible();
  expectSamePlace(await box(all), before);
  expectSamePlace(await box(ui.getByTestId("forward-button")), forward);
  await ui.getByTestId("bulk-forward-originals").click();
  await pageResult(target, "o");
  expect(server.received.filter((r) => r.path === "/echo?layout=draft")).toHaveLength(1);
});

for (const height of [800, 600]) {
  test(`Side-panel Intercept keeps the detail header fully visible below the queue at ${height}px tall`, async ({
    context,
    server,
    extensionId,
  }) => {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openSurface(context, extensionId, "sidepanel");
    await ui.setViewportSize({ width: 400, height });
    await target.bringToFront();
    await ui.getByTestId("attach-this-tab").click();
    await expect(ui.getByTestId("session-status")).toContainText("attached:");
    await ui.getByTestId("tab-intercept").click();
    await enableIntercept(ui, target);

    await startFetch(target, "hdr", "/echo?header=layout", {
      method: "POST",
      body: "a=1&b=2",
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    await expect(ui.getByTestId("queue-item")).toHaveCount(1);
    await selectItem(ui, "header=layout");

    const detail = ui.getByTestId("intercept-detail");
    const header = detail.locator(".pane-bar");
    await expect(header.getByTestId("view-credentials")).toBeVisible();
    // A short panel scrolls the tab instead of squeezing the header; bring it into view first.
    await header.scrollIntoViewIfNeeded();
    const h = await box(header);
    const queue = await box(ui.locator(".queue-list"));
    expect(h.y).toBeGreaterThanOrEqual(queue.y + queue.height - 1);
    expect(h.y).toBeGreaterThanOrEqual(0);
    expect(h.y + h.height).toBeLessThanOrEqual(height);
    expect(h.x + h.width).toBeLessThanOrEqual(400);
    // A one-line bar with a toggle button is taller than a squashed strip.
    const toggle = await box(header.getByTestId("intercept-view-raw"));
    expect(h.height).toBeGreaterThanOrEqual(toggle.height);

    await ui.getByTestId("forward-button").click();
    await pageResult(target, "hdr");
  });
}
