/// <reference types="chrome" />
import type { BrowserContext, Page } from "@playwright/test";
import { attachTo, expect, test } from "./fixtures";
import { openTarget, pageResult, startFetch } from "./intercept-helpers";
import { openSurface } from "./surfaces-helpers";

/** Real dashboard tabs only: the other surfaces are loaded by URL with `?surface=`. */
const dashboards = (context: BrowserContext): Page[] =>
  context.pages().filter((p) => /\/src\/ui\/index\.html(#.*)?$/.test(p.url()));

test("every open path reuses the one dashboard tab and focuses it", async ({
  context,
  extensionId,
}) => {
  const popup = await openSurface(context, extensionId, "popup");
  const panel = await openSurface(context, extensionId, "sidepanel");
  expect(dashboards(context)).toHaveLength(0);

  // None open: the popup button creates exactly one.
  await popup.getByTestId("open-dashboard").click();
  await expect.poll(() => dashboards(context).length).toBe(1);
  const dash = dashboards(context)[0] as Page;
  await expect(dash.getByTestId("surface-name")).toHaveText("dashboard");

  // Another surface, a second click: still one, and it is the visible tab again.
  await panel.bringToFront();
  await panel.getByTestId("open-dashboard").click();
  await expect.poll(() => dash.evaluate(() => document.visibilityState)).toBe("visible");
  await popup.bringToFront();
  await popup.getByTestId("open-dashboard").click();
  await expect.poll(() => dash.evaluate(() => document.visibilityState)).toBe("visible");
  expect(dashboards(context)).toHaveLength(1);

  // Closing it and clicking again yields exactly one new tab.
  await dash.close();
  await popup.bringToFront();
  await popup.getByTestId("open-dashboard").click();
  await expect.poll(() => dashboards(context).length).toBe(1);
  await new Promise((r) => setTimeout(r, 300));
  expect(dashboards(context)).toHaveLength(1);
});

test("Send to Repeater with side panel and dashboard open lands in exactly one surface", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dash = await openUi();
  await attachTo(dash, target);
  await startFetch(target, "h", "/echo?handoff=once");
  await pageResult(target, "h");
  const panel = await openSurface(context, extensionId, "sidepanel");
  const popup = await openSurface(context, extensionId, "popup");
  const recent = popup.getByTestId("popup-recent-item").filter({ hasText: "handoff=once" });
  await expect(recent).toHaveCount(1);
  await recent.getByTestId("popup-repeater").click();

  await expect(panel.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByTestId("repeater-request-editor")).toContainText("handoff=once");
  // The dashboard was never asked: it stays where it was and gains no Repeater entry.
  await dash.waitForTimeout(500);
  await expect(dash.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "false");
  await expect(dash.getByTestId("repeater-subtab")).toHaveCount(0);
  expect(dashboards(context)).toHaveLength(1);
});

test("a hash route switches the dashboard in place, without reload", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dash = await openUi();
  await attachTo(dash, target);
  await startFetch(target, "h", "/echo?handoff=hash");
  await pageResult(target, "h");
  await dash.evaluate(() => ((window as unknown as { __alive: boolean }).__alive = true));
  const row = dash.getByTestId("history-row").filter({ hasText: "handoff=hash" });
  await expect(row).toHaveCount(1);
  const id = await row.getAttribute("data-id");

  // The same call the helper makes for an existing tab: only the fragment changes.
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate(async (entry) => {
    const base = chrome.runtime.getURL("src/ui/index.html");
    const [tab] = await chrome.tabs.query({ url: `${base}*` });
    if (tab?.id !== undefined) {
      await chrome.tabs.update(tab.id, { url: `${base}#section=Repeater&entry=${entry}&n=e2e` });
    }
  }, id);

  await expect(dash.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(dash.getByTestId("repeater-request-editor")).toContainText("handoff=hash");
  expect(await dash.evaluate(() => (window as unknown as { __alive?: boolean }).__alive)).toBe(
    true,
  );
  expect(dashboards(context)).toHaveLength(1);
});

test("closing a tab removes it from the attach list without a focus event", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dash = await openUi();
  await dash.bringToFront();
  const option = dash.getByTestId("attach-select").locator("option", { hasText: target.url() });
  await expect(option).toHaveCount(1);
  await target.close();
  await expect(option).toHaveCount(0);
});

test("when the side panel cannot open, Repeater falls back to the one dashboard", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dash = await openUi();
  await attachTo(dash, target);
  await startFetch(target, "h", "/echo?handoff=fallback");
  await pageResult(target, "h");
  const popup = await openSurface(context, extensionId, "popup");
  const recent = popup.getByTestId("popup-recent-item").filter({ hasText: "handoff=fallback" });
  await expect(recent).toHaveCount(1);
  await popup.evaluate(() => {
    chrome.sidePanel.open = () => Promise.reject(new Error("refused"));
  });
  await recent.getByTestId("popup-repeater").click();

  await expect(dash.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(dash.getByTestId("repeater-request-editor")).toContainText("handoff=fallback");
  expect(dashboards(context)).toHaveLength(1);
});
