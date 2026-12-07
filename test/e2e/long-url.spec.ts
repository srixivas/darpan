import type { Locator, Page } from "@playwright/test";
import { test, expect, attachTo } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  openTarget,
  startFetch,
} from "./intercept-helpers";

const URLS = {
  query: `/echo?q=${"a1b2".repeat(2000)}`,
  segment: `/seg${"x".repeat(3000)}`,
};
const WIDTHS = [1280, 640, 420];
const HEIGHT = 800;

type Box = { x: number; y: number; width: number; height: number };

async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox();
  if (!b) throw new Error("element has no layout box");
  return b;
}

/** A button the user can actually reach: inside the viewport and not covered. */
async function expectReachable(ui: Page, l: Locator, width: number): Promise<void> {
  await expect(l).toBeVisible();
  const b = await box(l);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
  expect(b.y + b.height).toBeLessThanOrEqual(HEIGHT);
  await l.click({ trial: true });
}

/** A viewer keeps real height, ends inside the window and does not overlap `above`. */
async function expectViewer(l: Locator, above?: Locator): Promise<void> {
  const b = await box(l);
  expect(b.height).toBeGreaterThan(60);
  expect(b.y + b.height).toBeLessThanOrEqual(HEIGHT + 1);
  if (above) {
    const a = await box(above);
    expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
  }
}

async function noHorizontalScroll(ui: Page): Promise<void> {
  const overflow = await ui.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const [kind, path] of Object.entries(URLS)) {
  for (const width of WIDTHS) {
    test(`History detail stays bounded with a long ${kind} URL at ${width}px`, async ({
      context,
      server,
      openUi,
    }) => {
      const target = await openTarget(context, `${server.url}/page`);
      const ui = await openUi();
      await ui.setViewportSize({ width, height: HEIGHT });
      await attachTo(ui, target);
      await target.evaluate((p) => fetch(p).then((r) => r.text()), path);
      await ui
        .getByTestId("history-row")
        .filter({ has: ui.locator(`[title$="${path}"]`) })
        .click();

      const url = ui.getByTestId("detail-url");
      await expect(url).toBeVisible();
      expect((await box(url)).height).toBeLessThanOrEqual(3 * 20);
      const bar = await box(ui.locator(".detail-bar"));
      expect(bar.height).toBeLessThanOrEqual(120);
      await expect(url).toHaveAttribute("aria-label", `${server.url}${path}`);

      const send = ui.getByTestId("send-to-repeater");
      await expectReachable(ui, send, width);
      await expectReachable(ui, ui.getByTestId("copy-curl-button"), width);
      const request = ui.getByTestId("detail-request");
      const response = ui.getByTestId("detail-response");
      await expectViewer(request);
      await expectViewer(response, request);
      await noHorizontalScroll(ui);

      // Expanding shows the whole URL in a bounded, scrollable box.
      await ui.getByTestId("detail-url-toggle").click();
      const full = ui.getByTestId("detail-url");
      await expect(full).toHaveText(`${server.url}${path}`);
      expect((await box(full)).height).toBeLessThanOrEqual(HEIGHT * 0.3);
      await expectViewer(response, request);
      await noHorizontalScroll(ui);
    });
  }

  for (const width of WIDTHS) {
    test(`Intercept and Repeater stay bounded with a long ${kind} URL at ${width}px`, async ({
      context,
      server,
      openUi,
    }) => {
      const target = await openTarget(context, `${server.url}/page`);
      const ui = await openUi();
      await ui.setViewportSize({ width, height: HEIGHT });
      await attachAndOpenIntercept(ui, target);
      await enableIntercept(ui, target);
      await startFetch(target, "long", path);
      await expect(ui.getByTestId("queue-item")).toHaveCount(1);
      await ui.getByTestId("queue-item").click();

      const detail = ui.getByTestId("intercept-detail");
      await expect(detail.getByTestId("raw-editor").locator(".cm-line").first()).toBeVisible();
      expect((await box(detail.locator(".pane-bar").first())).height).toBeLessThanOrEqual(120);
      await expectReachable(ui, detail.getByTestId("forward-button"), width);
      await expectReachable(ui, detail.getByTestId("drop-button"), width);
      await expectViewer(detail.getByTestId("raw-editor"));
      await noHorizontalScroll(ui);

      // Wider fonts move Send to Repeater into More; either way it must be reachable.
      const send = detail.getByTestId("send-to-repeater");
      if (!(await send.isVisible())) await detail.getByTestId("action-bar-more").click();
      await send.click();
      await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
      const editor = ui.getByTestId("repeater-request-editor");
      await expect(editor.locator(".cm-line").first()).toBeVisible();
      await expectReachable(ui, ui.getByTestId("repeater-send"), width);
      await expectViewer(editor);
      const scroller = editor.locator(".cm-scroller");
      expect(
        await scroller.evaluate((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > 0),
      ).toBe(true);
      await noHorizontalScroll(ui);
    });
  }
}
