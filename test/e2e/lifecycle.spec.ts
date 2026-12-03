/// <reference types="chrome" />
import { attachTo, test, expect, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  startFetch,
} from "./intercept-helpers";
import { inServiceWorker, openSurface } from "./surfaces-helpers";

// Longer than the release grace (3 s), so a release that was going to happen has happened.
const PAST_GRACE_MS = 4500;

test("closing the side panel while the dashboard stays open keeps interception and releases nothing", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "a", "/echo?life=a");
  await startFetch(target, "b", "/echo?life=b");
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);

  const panel = await openSurface(context, extensionId, "sidepanel");
  await panel.close();
  await ui.waitForTimeout(PAST_GRACE_MS);

  await expect(ui.getByTestId("queue-item")).toHaveCount(2);
  expect(await isPending(target, "a")).toBe(true);
  expect(await isPending(target, "b")).toBe(true);
  expect(server.received.some((r) => r.path.startsWith("/echo?life="))).toBe(false);
  await expect(ui.getByTestId("intercept-notice")).toHaveCount(0);
});

test("with every surface closed the pauses are released after the grace and the notice shows on reopen", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "a", "/echo?life=gone");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);

  await ui.close();

  // Nobody is left to forward it: the page's request completes unedited and unharmed.
  const seen = await pageResult(target, "a");
  expect(seen.ok).toBe(true);
  expect(server.received.some((r) => r.path === "/echo?life=gone")).toBe(true);

  const again = await openUi();
  const notice = again.getByTestId("intercept-notice");
  await expect(notice).toContainText("1 request was released");
  // The wish survives: interception is back on without the user touching it.
  await again.getByTestId("tab-intercept").click();
  await expect(again.getByTestId("intercept-toggle")).toBeChecked();
  await again.getByRole("button", { name: "Dismiss notice" }).click();
  await expect(notice).toHaveCount(0);
});

test("a reconnecting surface within the grace period loses nothing", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const panel = await openSurface(context, extensionId, "sidepanel");
  await target.bringToFront();
  await panel.getByTestId("attach-this-tab").click();
  await expect(panel.getByTestId("session-status")).toContainText("attached");
  await panel.getByTestId("tab-intercept").click();
  await enableIntercept(panel, target);
  await startFetch(target, "a", "/echo?life=hop");
  await expect(panel.getByTestId("queue-item")).toHaveCount(1);

  await panel.close();
  const next = await openSurface(context, extensionId, "sidepanel");
  await next.getByTestId("tab-intercept").click();
  await expect(next.getByTestId("queue-item")).toHaveCount(1);
  expect(await isPending(target, "a")).toBe(true);
});

test("closing the attached tab shows why the session ended and empties the queue", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "a", "/echo?life=tab");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);

  await target.close();

  await expect(ui.getByTestId("session-status")).toContainText("tab closed");
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
  await expect(ui.getByTestId("intercept-notice")).toHaveCount(0);
});

test("a body that history did not auto-fetch loads on demand", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  // A response over the auto-fetch size is not read when it finishes; opening it fetches it.
  await target.evaluate(async () => {
    const r = await fetch("/echo?lazy=1", { method: "POST", body: "z".repeat(400 * 1024) });
    await r.text();
  });
  const row = historyRow(ui, "/echo?lazy=1");
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(ui.getByTestId("detail-response")).toContainText("bodyBase64");
  await expect(ui.getByTestId("detail-response")).not.toContainText("Body not loaded");
});

// Observed in Chrome: discarding gives the tab a new id. tabs.onReplaced(new, old) fires first, then
// the debugger detaches the old id with "target_closed", then onUpdated{discarded} on the new id.
test("discarding the attached tab ends the session as discarded, with a reattach button", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const other = await openTarget(context, `${server.url}/json`);
  await other.bringToFront();
  const ui = await openUi();
  await attachTo(ui, target);

  await inServiceWorker(context, async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url?.endsWith("/page"));
    if (tab?.id !== undefined) await chrome.tabs.discard(tab.id);
  });

  await expect(ui.getByTestId("session-status")).toContainText("discarded");
  await expect(ui.getByTestId("reattach")).toBeVisible();
});
