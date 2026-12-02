/// <reference types="chrome" />
import { attachTo, test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  isPending,
  openTarget,
  pageResult,
  queueItem,
  rewriteEditor,
  selectItem,
  setToggle,
  startFetch,
} from "./intercept-helpers";
import { inServiceWorker, openSurface } from "./surfaces-helpers";

test("side panel: narrow layout, attach this tab, history drawer focus and Escape", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const panel = await openSurface(context, extensionId, "sidepanel");
  await target.bringToFront();

  await expect(panel.getByTestId("layout-narrow")).toBeVisible();
  await expect(panel.getByTestId("active-tab")).toContainText("page");
  await panel.getByTestId("attach-this-tab").click();
  await expect(panel.getByTestId("session-status")).toContainText("attached: page");

  await target.reload();
  const rows = panel.getByTestId("history-row");
  await expect(rows.first()).toBeVisible();
  await rows.first().click();

  const drawer = panel.getByTestId("detail-drawer");
  await expect(drawer).toBeVisible();
  await expect(panel.getByTestId("drawer-back")).toBeFocused();
  await expect(panel.locator(".history-list")).toHaveJSProperty("inert", true);
  await expect(panel.locator(".app-header")).toHaveJSProperty("inert", true);
  await expect(panel.locator(".current-tab")).toHaveJSProperty("inert", true);

  // Tab and Shift+Tab never leave the drawer, however many times they are pressed.
  const insideDrawer = () =>
    panel.evaluate(() => document.activeElement?.closest('[data-testid="detail-drawer"]') !== null);
  for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await panel.keyboard.press(key);
    expect(await insideDrawer()).toBe(true);
  }

  await panel.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(panel.locator(".history-list")).toHaveJSProperty("inert", false);
  await expect(panel.locator('[role="rowgroup"]')).toBeFocused();

  // The Back button closes it too.
  await rows.first().click();
  await expect(drawer).toBeVisible();
  await panel.getByTestId("drawer-back").click();
  await expect(drawer).toHaveCount(0);
});

test("side panel never switches the debugger when the active tab changes", async ({
  context,
  server,
  extensionId,
}) => {
  const a = await openTarget(context, `${server.url}/page`);
  const b = await openTarget(context, `${server.url}/json`);
  const panel = await openSurface(context, extensionId, "sidepanel");
  await a.bringToFront();
  await panel.getByTestId("attach-this-tab").click();
  await expect(panel.getByTestId("session-status")).toContainText("attached: page");
  await expect(panel.getByTestId("switch-tab-banner")).toHaveCount(0);

  await b.bringToFront();
  await expect(panel.getByTestId("switch-tab-banner")).toContainText("Attached to page");
  // Still attached to A: A's traffic is captured, B's is not.
  await expect(panel.getByTestId("session-status")).toContainText("attached: page");
  await startFetch(b, "fromB", "/echo?from=b");
  await pageResult(b, "fromB");
  await startFetch(a, "fromA", "/echo?from=a");
  await pageResult(a, "fromA");
  await expect(panel.getByTestId("history-row").filter({ hasText: "from=a" })).toHaveCount(1);
  await expect(panel.getByTestId("history-row").filter({ hasText: "from=b" })).toHaveCount(0);

  await panel.getByTestId("switch-tab-button").click();
  await expect(panel.getByTestId("switch-tab-banner")).toHaveCount(0);
  await expect(panel.getByTestId("session-status")).not.toContainText("attached: page");
  await expect(panel.getByTestId("session-status")).toContainText("attached:");
  await startFetch(b, "afterSwitch", "/echo?after=switch");
  await pageResult(b, "afterSwitch");
  await expect(panel.getByTestId("history-row").filter({ hasText: "after=switch" })).toHaveCount(1);
});

test("side panel names the attached tab when the active tab cannot be debugged", async ({
  context,
  server,
  extensionId,
}) => {
  const a = await openTarget(context, `${server.url}/page`);
  const panel = await openSurface(context, extensionId, "sidepanel");
  await a.bringToFront();
  await panel.getByTestId("attach-this-tab").click();
  await expect(panel.getByTestId("session-status")).toContainText("attached: page");

  const other = await context.newPage();
  await other.goto("chrome://version");
  await other.bringToFront();
  await expect(panel.getByTestId("active-tab")).toContainText("Attached to page");
  await expect(panel.getByTestId("attach-this-tab")).toHaveCount(0);
  await expect(panel.getByTestId("session-status")).toContainText("attached: page");
});

test("popup: compact layout, one-click attach, queue, forward, drop and recent requests", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const popup = await openSurface(context, extensionId, "popup");
  await target.bringToFront();

  await expect(popup.getByTestId("layout-compact")).toBeVisible();
  await expect(popup.getByTestId("popup-connection")).toHaveAttribute("aria-label", /^connected/);
  await popup.getByTestId("attach-this-tab").click();
  await expect(popup.getByTestId("session-status")).toContainText("attached: page");

  // The toggle applies whether or not Chrome lets the popup open the side panel here.
  await popup.getByTestId("intercept-toggle").click();
  await expect(popup.getByTestId("intercept-toggle")).toBeChecked();
  server.reset();
  await startFetch(target, "f", "/echo?pop=forward");
  await startFetch(target, "d", "/echo?pop=drop");
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("2");
  const items = popup.getByTestId("popup-queue-item");
  await expect(items).toHaveCount(2);

  await items.filter({ hasText: "pop=forward" }).getByTestId("popup-forward").click();
  expect(await pageResult(target, "f")).toMatchObject({ ok: true, status: 200 });
  expect(server.received.filter((r) => r.path === "/echo?pop=forward")).toHaveLength(1);

  await items.filter({ hasText: "pop=drop" }).getByTestId("popup-drop").click();
  expect(await pageResult(target, "d")).toEqual({ ok: false, error: "TypeError" });
  expect(server.received.filter((r) => r.path === "/echo?pop=drop")).toHaveLength(0);
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("0");

  await expect(
    popup.getByTestId("popup-recent-item").filter({ hasText: "pop=forward" }),
  ).toHaveCount(1);
});

test("popup queue supports keyboard selection, forwarding and full queue handoff", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const popup = await openSurface(context, extensionId, "popup");
  await target.bringToFront();
  await popup.getByTestId("attach-this-tab").click();
  await popup.getByTestId("intercept-toggle").click();
  server.reset();
  for (let i = 0; i < 8; i++) await startFetch(target, `k${i}`, `/echo?popup-key=${i}`);
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("8");
  const rows = popup.getByTestId("popup-queue-item");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toContainText("popup-key=1");
  await rows.nth(0).focus();
  await popup.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await popup.keyboard.press("Enter");
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await popup.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  expect(await pageResult(target, "k1")).toMatchObject({ ok: true, status: 200 });
  expect(server.received.filter((r) => r.path === "/echo?popup-key=1")).toHaveLength(1);
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("7");
  await rows.nth(0).focus();
  await popup.keyboard.press("Enter");
  await popup.keyboard.press(process.platform === "darwin" ? "Meta+D" : "Control+D");
  expect(await pageResult(target, "k0")).toEqual({ ok: false, error: "TypeError" });
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("6");
  await popup.getByTestId("popup-open-queue").click();
  const panel = await openSurface(context, extensionId, "sidepanel");
  await panel.getByTestId("tab-intercept").click();
  await expect(panel.getByTestId("queue-item")).toHaveCount(6);
});

test("releasing waits for the last surface: others keep pauses, the grace period absorbs a handoff", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dashboard = await openUi();
  await attachAndOpenIntercept(dashboard, target);
  await setToggle(dashboard, "intercept-toggle", true);
  const panel = await openSurface(context, extensionId, "sidepanel");

  await startFetch(target, "p", "/echo?surf=1");
  await expect(queueItem(dashboard, "surf=1")).toHaveCount(1);

  // Closing one of two surfaces releases nothing. "Still paused" cannot be awaited as an event,
  // so poll the invariant until a wall-clock deadline past the 1.5 s grace has been reached.
  await dashboard.close();
  const deadline = Date.now() + 2500;
  await expect
    .poll(
      async () => {
        expect(await isPending(target, "p")).toBe(true);
        return Date.now() >= deadline;
      },
      { intervals: [200], timeout: 10_000 },
    )
    .toBe(true);
  await panel.getByTestId("tab-intercept").click();
  await expect(queueItem(panel, "surf=1")).toHaveCount(1);

  // Last surface gone: released after the grace period.
  const closedAt = Date.now();
  await panel.close();
  expect(await pageResult(target, "p")).toMatchObject({ ok: true, status: 200 });
  expect(Date.now() - closedAt).toBeGreaterThanOrEqual(1000);

  // A handoff inside the grace period keeps pauses: close the only surface, open another at once.
  const next = await openUi();
  await next.getByTestId("tab-intercept").click();
  await expect(next.getByTestId("intercept-toggle")).toBeChecked();
  await startFetch(target, "q", "/echo?surf=2");
  await expect(queueItem(next, "surf=2")).toHaveCount(1);
  // Connect the new surface before the old one goes: the order is deterministic and the
  // handoff does not depend on how fast a page loads inside the 1.5 s grace period.
  const handoff = await openSurface(context, extensionId, "sidepanel");
  await next.close();
  await handoff.getByTestId("tab-intercept").click();
  await expect(queueItem(handoff, "surf=2")).toHaveCount(1);
  expect(await isPending(target, "q")).toBe(true);
  await handoff.getByTestId("forward-button").click();
  expect(await pageResult(target, "q")).toMatchObject({ ok: true, status: 200 });
});

test("an edit held in the dashboard is flagged in the popup, which asks before sending the original", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dashboard = await openUi();
  await attachAndOpenIntercept(dashboard, target);
  await setToggle(dashboard, "intercept-toggle", true);
  const popup = await openSurface(context, extensionId, "popup");
  server.reset();

  await startFetch(target, "e", "/echo?draft=original");
  await selectItem(dashboard, "draft=original");
  await rewriteEditor(dashboard, (lines) => [
    (lines[0] ?? "").replace("draft=original", "draft=edited"),
    ...lines.slice(1),
  ]);
  // The window holding the edit shows its own marker, not the "elsewhere" one.
  await expect(queueItem(dashboard, "draft=original").getByLabel("edited")).toBeVisible();
  await expect(dashboard.getByTestId("edited-elsewhere")).toHaveCount(0);

  const row = popup.getByTestId("popup-queue-item").filter({ hasText: "draft=original" });
  await expect(row.getByTestId("edited-elsewhere")).toBeVisible();
  await expect(row.getByTestId("edited-elsewhere")).toHaveAttribute(
    "title",
    "edited in another Darpan window",
  );

  // Forward from the popup asks first; cancelling keeps the request paused.
  await row.getByTestId("popup-forward").click();
  const confirm = popup.getByTestId("elsewhere-confirm");
  await expect(confirm).toContainText("Forward the original (unsent edit elsewhere will be lost)?");
  await confirm.getByTestId("elsewhere-confirm-cancel").click();
  await expect(confirm).toHaveCount(0);
  expect(await isPending(target, "e")).toBe(true);

  // Confirming sends the original, as the popup has no edit of its own.
  await row.getByTestId("popup-forward").click();
  await popup.getByTestId("elsewhere-confirm-go").click();
  expect(await pageResult(target, "e")).toMatchObject({ ok: true, status: 200 });
  expect(server.received.map((r) => r.path)).toContain("/echo?draft=original");
  expect(server.received.map((r) => r.path)).not.toContain("/echo?draft=edited");
  await expect(popup.getByTestId("popup-pending-count")).toHaveText("0");
});

test("settings: icon click behaviour is applied to the toolbar", async ({ context, openUi }) => {
  const ui = await openUi();
  await ui.getByTestId("tab-settings").click();
  await expect(ui.getByTestId("settings")).toBeVisible();
  await expect(ui.getByTestId("about-version")).toContainText("Darpan v");
  await expect(ui.getByTestId("setting-theme")).toBeVisible();
  await expect(ui.getByTestId("settings").locator("kbd").first()).toBeVisible();

  const read = () =>
    inServiceWorker(context, async () => ({
      popup: await chrome.action.getPopup({}),
      onClick: (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick ?? false,
    }));
  const cases = [
    { mode: "sidepanel", label: "Side panel", popup: false, onClick: true },
    { mode: "dashboard", label: "Dashboard", popup: false, onClick: false },
    { mode: "popup", label: "Popup", popup: true, onClick: false },
  ] as const;
  for (const c of cases) {
    // click, not check(): the radio follows the background's echo, so it may not be ticked yet
    // when the click returns, which check() reports as an error.
    await ui.getByTestId(`setting-icon-action-${c.mode}`).click();
    await expect(ui.getByTestId("setting-icon-action-effective")).toHaveText(`Current: ${c.label}`);
    await expect(ui.getByTestId(`setting-icon-action-${c.mode}`)).toBeChecked();
    await expect
      .poll(async () => {
        const r = await read();
        return { popup: r.popup.endsWith("popup.html"), onClick: r.onClick };
      })
      .toEqual({ popup: c.popup, onClick: c.onClick });
    if (!c.popup) expect((await read()).popup).toBe("");
  }
});

test("focus handoff: a recent request chosen in the popup is selected in the side panel", async ({
  context,
  server,
  extensionId,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const popup = await openSurface(context, extensionId, "popup");
  // Open the panel page first: the popup click also opens a real side panel (Chrome allows it
  // for this click's gesture; it is not listed in context.pages()), and that one would take
  // the request from storage before a panel opened afterwards could. Every open panel
  // reacts to the storage change, so the page we hold sees it too.
  const panel = await openSurface(context, extensionId, "sidepanel");
  await target.bringToFront();
  await popup.getByTestId("attach-this-tab").click();
  await expect(popup.getByTestId("session-status")).toContainText("attached: page");
  await startFetch(target, "h", "/echo?handoff=1");
  await pageResult(target, "h");
  const recent = popup.getByTestId("popup-recent-item").filter({ hasText: "handoff=1" });
  await expect(recent).toHaveCount(1);
  const id = await recent.getAttribute("data-id");
  await expect(panel.getByTestId("history-row")).toHaveCount(1);
  await recent.click();

  await expect(panel.locator(`[data-testid="history-row"][data-id="${id}"]`)).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(panel.getByTestId("detail-drawer")).toBeVisible();
  await expect(panel.getByTestId("drawer-back")).toBeFocused();
});

test("narrow dashboard: attaches to another tab and captures traffic", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const dashboard = await openUi();
  await dashboard.setViewportSize({ width: 500, height: 700 });
  await expect(dashboard.getByTestId("layout-narrow")).toBeVisible();
  // The dashboard is its own active tab, so it needs the picker, not "Attach to this tab".
  await expect(dashboard.getByTestId("attach-this-tab")).toHaveCount(0);
  await attachTo(dashboard, target);
  await startFetch(target, "n", "/echo?narrow=1");
  await pageResult(target, "n");
  await expect(dashboard.getByTestId("history-row").filter({ hasText: "narrow=1" })).toHaveCount(1);
});
