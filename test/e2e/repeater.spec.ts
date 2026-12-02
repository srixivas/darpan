import type { Page } from "@playwright/test";
import { startTestServer } from "../server/server";
import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  isPending,
  openTarget,
  pageResult,
  selectItem,
  setToggle,
  startFetch,
  waitUntilPausing,
} from "./intercept-helpers";
import { openSurface } from "./surfaces-helpers";

async function repeaterEditorLines(ui: Page): Promise<string[]> {
  return ui
    .getByTestId("repeater-request-editor")
    .locator(".cm-line")
    .evaluateAll((els) => els.map((e) => e.textContent ?? ""));
}

async function rewriteRepeaterEditor(
  ui: Page,
  change: (lines: string[]) => string[],
): Promise<void> {
  const lines = change(await repeaterEditorLines(ui));
  const content = ui.getByTestId("repeater-request-editor").locator(".cm-content");
  await content.click();
  await ui.keyboard.press("ControlOrMeta+a");
  await ui.keyboard.press("Delete");
  await ui.keyboard.insertText(lines.join("\n"));
  await expect.poll(() => repeaterEditorLines(ui)).toEqual(lines);
}

test("History -> Send to Repeater -> edit & send, Set-Cookie, back/forward, rename, and reload persistence", async ({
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
      headers: { "x-test": "original", "content-type": "text/plain" },
      body: "orig-body",
    }),
  );

  const row = historyRow(ui, "/echo");
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(ui.getByTestId("send-to-repeater")).toBeVisible();
  await ui.getByTestId("send-to-repeater").click();

  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("POST /echo");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("orig-body");

  await rewriteRepeaterEditor(ui, (lines) =>
    lines.map((l) =>
      l.replace("x-test: original", "x-test: edited").replace("orig-body", "edited-body"),
    ),
  );

  server.reset();
  await ui.getByTestId("repeater-send").click();

  const response = ui.getByTestId("repeater-response");
  await expect(response).toContainText("200");
  await expect(response).toContainText('"x-test": "edited"');
  await expect(response).toContainText("ZWRpdGVkLWJvZHk=");
  await response.getByTestId("view-raw").click();
  await expect(response).toContainText('"x-test":"edited"');

  const hits = server.received.filter((r) => r.method === "POST" && r.path === "/echo");
  expect(hits).toHaveLength(1);
  expect(hits[0]?.headers["x-test"]).toBe("edited");
  expect(hits[0]?.body.toString("utf8")).toBe("edited-body");

  // Second request on the same tab: verify Set-Cookie headers are shown in raw response.
  const host = new URL(server.url).host;
  await rewriteRepeaterEditor(ui, () => ["GET /cookie HTTP/1.1", `Host: ${host}`, "", ""]);
  await ui.getByTestId("repeater-send").click();
  await expect(response).toContainText("set-cookie: session=abc; Path=/; HttpOnly");
  await expect(response).toContainText("set-cookie: theme=dark; Path=/");
  await expect(ui.getByTestId("repeater-history-pos")).toHaveText("2/2");

  // Back / Forward navigation restores request & response.
  await expect(ui.getByTestId("repeater-back")).toBeEnabled();
  await expect(ui.getByTestId("repeater-forward")).toBeDisabled();
  await ui.getByTestId("repeater-back").click();
  await expect(ui.getByTestId("repeater-history-pos")).toHaveText("1/2");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("POST /echo");
  await expect(response).toContainText("ZWRpdGVkLWJvZHk=");
  await expect(ui.getByTestId("repeater-back")).toBeDisabled();
  await expect(ui.getByTestId("repeater-forward")).toBeEnabled();

  await ui.getByTestId("repeater-forward").click();
  await expect(ui.getByTestId("repeater-history-pos")).toHaveText("2/2");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("GET /cookie");
  await expect(response).toContainText("session=abc");

  // Rename tab.
  await ui.getByTestId("repeater-rename-tab").click();
  const renameInput = ui.getByTestId("repeater-rename-input");
  await renameInput.fill("Cookie Check");
  await renameInput.press("Enter");
  await expect(ui.getByTestId("repeater-subtab").first()).toContainText("Cookie Check");

  // Persist across UI reload.
  await ui.reload();
  await ui.getByTestId("tab-repeater").click();
  await expect(ui.getByTestId("repeater-subtab").first()).toContainText("Cookie Check");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("GET /cookie");
  await expect(ui.getByTestId("repeater-response")).toContainText("session=abc");
  await expect(ui.getByTestId("repeater-back")).toBeEnabled();
});

test("Paste cURL validates errors and creates a sendable Repeater tab", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await ui.getByTestId("tab-repeater").click();

  await ui.getByTestId("repeater-paste-curl").click();
  await expect(ui.getByTestId("paste-curl-modal")).toBeVisible();

  await ui.getByTestId("paste-curl-input").fill("not a curl command");
  await ui.getByTestId("paste-curl-submit").click();
  await expect(ui.getByTestId("paste-curl-error")).toContainText("expected curl command");
  await expect(ui.getByTestId("paste-curl-modal")).toBeVisible();

  await ui
    .getByTestId("paste-curl-input")
    .fill(`curl -X PUT -H 'X-From-Curl: yes' -d '{"from":"curl"}' ${server.url}/echo?curl=1`);
  await ui.getByTestId("paste-curl-submit").click();
  await expect(ui.getByTestId("paste-curl-modal")).toHaveCount(0);

  await expect(ui.getByTestId("repeater-request-editor")).toContainText("PUT /echo?curl=1");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("X-From-Curl: yes");

  server.reset();
  await ui.getByTestId("repeater-request-editor").locator(".cm-content").click();
  await ui.keyboard.press("ControlOrMeta+Enter");

  await expect(ui.getByTestId("repeater-response")).toContainText("200");
  const hits = server.received.filter((r) => r.method === "PUT" && r.path === "/echo?curl=1");
  expect(hits).toHaveLength(1);
  expect(hits[0]?.headers["x-from-curl"]).toBe("yes");
  expect(hits[0]?.body.toString("utf8")).toBe('{"from":"curl"}');
});

test("cross-origin send works without OPTIONS and page fetch hook never sees the marker", async ({
  context,
  server,
  openUi,
}) => {
  const other = await startTestServer({ port: 0 });
  try {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachTo(ui, target);

    await target.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { __hookedFetches: string[] }).__hookedFetches = seen;
      const orig = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
        seen.push(url);
        return orig(input, init);
      };
    });

    await ui.getByTestId("tab-repeater").click();
    await ui.getByTestId("repeater-new-tab").click();

    const otherHost = new URL(other.url).host;
    await rewriteRepeaterEditor(ui, () => [
      "PUT /cors HTTP/1.1",
      `Host: ${otherHost}`,
      "X-Custom: cross",
      "",
      "cross-body",
    ]);
    await ui.getByTestId("repeater-send").click();

    const response = ui.getByTestId("repeater-response");
    await expect(response).toContainText("200");
    await expect(response).toContainText('"method": "PUT"');
    await expect(response).toContainText('"x-custom": "cross"');

    expect(other.received.some((r) => r.method === "OPTIONS")).toBe(false);
    expect(other.received.some((r) => r.path.includes("__darpan"))).toBe(false);
    const put = other.received.find((r) => r.method === "PUT" && r.path === "/cors");
    expect(put?.body.toString("utf8")).toBe("cross-body");

    // Non-CORS endpoint on another origin also succeeds in Repeater.
    await rewriteRepeaterEditor(ui, () => [
      "POST /echo?nocors=1 HTTP/1.1",
      `Host: ${otherHost}`,
      "Content-Type: text/plain",
      "",
      "secret-cross",
    ]);
    await ui.getByTestId("repeater-send").click();
    await expect(response).toContainText("c2VjcmV0LWNyb3Nz");

    const hooked = await target.evaluate(
      () => (window as unknown as { __hookedFetches: string[] }).__hookedFetches,
    );
    expect(hooked).toEqual([]);
  } finally {
    await other.close();
  }
});

test("follow redirects toggle, error display, and Copy as cURL", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  await ui.getByTestId("tab-repeater").click();
  await ui.getByTestId("repeater-new-tab").click();

  const host = new URL(server.url).host;
  await rewriteRepeaterEditor(ui, () => ["GET /redirect HTTP/1.1", `Host: ${host}`, "", ""]);

  await ui.getByTestId("repeater-send").click();
  const response = ui.getByTestId("repeater-response");
  await expect(response).toContainText("302");
  await expect(response).toContainText("location: /json");

  await ui.getByTestId("repeater-follow-redirects").check();
  await ui.getByTestId("repeater-send").click();
  await expect(response).toContainText("200");
  await expect(response).toContainText('"items"');

  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  const copied = await ui.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("curl");
  expect(copied).toContain("/redirect");

  // Detach -> error surfaces cleanly without hanging.
  await ui.getByTestId("detach-button").click();
  await ui.getByTestId("repeater-send").click();
  await expect(ui.getByTestId("repeater-error")).toContainText("not attached");
});

test("body read timeout shows an error and nothing hangs on subsequent sends", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  await ui.getByTestId("tab-repeater").click();
  await ui.getByTestId("repeater-new-tab").click();

  const host = new URL(server.url).host;
  await rewriteRepeaterEditor(ui, () => ["GET /hang-body HTTP/1.1", `Host: ${host}`, "", ""]);
  await ui.getByTestId("repeater-send").click();

  const response = ui.getByTestId("repeater-response");
  await expect(response).toContainText("body read timed out", { timeout: 10_000 });
  await expect(ui.getByTestId("repeater-sending-badge")).toHaveCount(0);

  await rewriteRepeaterEditor(ui, () => ["GET /json HTTP/1.1", `Host: ${host}`, "", ""]);
  await ui.getByTestId("repeater-send").click();
  await expect(response).toContainText('"items"');
});

test("Intercept Send to Repeater keeps item paused; Popup Repeater opens side panel in narrow layout", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
  await waitUntilPausing(ui, target);

  await startFetch(target, "r1", "/echo?from=intercept", {
    method: "POST",
    body: "paused-body",
  });
  await selectItem(ui, "from=intercept");

  await ui.getByTestId("send-to-repeater").click();
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("paused-body");
  expect(await isPending(target, "r1")).toBe(true);

  await ui.getByTestId("tab-intercept").click();
  await ui.getByTestId("forward-button").click();
  expect(await pageResult(target, "r1")).toMatchObject({ ok: true, status: 200 });

  // Popup recent Repeater button opens/focuses side panel Repeater + narrow layout toggle works.
  const panel = await openSurface(context, extensionId, "sidepanel");
  const popup = await openSurface(context, extensionId, "popup");
  const recent = popup.getByTestId("popup-recent-item").filter({ hasText: "from=intercept" });
  await expect(recent).toHaveCount(1);
  await recent.getByTestId("popup-repeater").click();

  await expect(panel.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByTestId("repeater-request-editor")).toContainText("paused-body");
  await expect(panel.getByTestId("repeater-narrow-toggle")).toBeVisible();

  await panel.getByTestId("repeater-view-request").click();
  await expect(panel.getByTestId("repeater-response")).toBeHidden();
  await panel.getByTestId("repeater-view-response").click();
  await expect(panel.getByTestId("repeater-request")).toBeHidden();
  await panel.getByTestId("repeater-view-both").click();
  await expect(panel.getByTestId("repeater-request")).toBeVisible();
  await expect(panel.getByTestId("repeater-response")).toBeVisible();

  // Ctrl/Cmd+R in History sends selected entry to Repeater, and closing a sub-tab removes it.
  await ui.getByTestId("tab-repeater").click();
  const beforeTabs = await ui.getByTestId("repeater-subtab").count();
  await ui.getByTestId("tab-history").click();
  await historyRow(ui, "/echo?from=intercept").click();
  await expect(ui.getByTestId("send-to-repeater")).toBeVisible();
  await ui.keyboard.press("ControlOrMeta+r");
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("repeater-subtab")).toHaveCount(beforeTabs + 1);
  await ui.getByTestId("repeater-close-tab").last().click();
  await expect(ui.getByTestId("repeater-subtab")).toHaveCount(beforeTabs);
});

test("narrow view preserves undo & response mode; accessibility shortcuts, modal focus trap, and binary body warning", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  // Ctrl/Cmd+R in History with no row selected must not reload the page.
  await ui.evaluate(() => {
    (window as unknown as { __darpanNoReload: boolean }).__darpanNoReload = true;
  });
  await ui.keyboard.press("ControlOrMeta+r");
  expect(
    await ui.evaluate(() => (window as unknown as { __darpanNoReload: boolean }).__darpanNoReload),
  ).toBe(true);

  // Binary request body in History strips placeholder and shows a clean warning in Repeater.
  await target.evaluate(() =>
    fetch("/echo?bin=1", {
      method: "POST",
      body: new Uint8Array([0xff, 0xfe, 0x00, 0x01]),
    }),
  );
  const binRow = historyRow(ui, "/echo?bin=1");
  await expect(binRow).toHaveCount(1);
  await binRow.click();
  await expect(ui.getByTestId("send-to-repeater")).toBeVisible();
  await ui.getByTestId("send-to-repeater").click();
  await expect(ui.getByTestId("repeater-tab-warnings")).toContainText("Binary request body");
  await expect(ui.getByTestId("repeater-request-editor")).not.toContainText("[binary body:");

  // PasteCurlModal: Tab traps inside modal, Escape closes and restores focus.
  const pasteBtn = ui.getByTestId("repeater-paste-curl");
  await pasteBtn.focus();
  await pasteBtn.click();
  await expect(ui.getByTestId("paste-curl-modal")).toBeVisible();
  await expect(ui.getByTestId("paste-curl-input")).toBeFocused();
  await ui.keyboard.press("Tab");
  await expect(ui.getByTestId("paste-curl-submit")).toBeFocused();
  await ui.keyboard.press("Tab");
  await expect(ui.getByTestId("paste-curl-cancel")).toBeFocused();
  await ui.keyboard.press("Tab");
  await expect(ui.getByTestId("paste-curl-input")).toBeFocused();
  await ui.keyboard.press("Escape");
  await expect(ui.getByTestId("paste-curl-modal")).toHaveCount(0);
  await expect(pasteBtn).toBeFocused();

  // RepeaterSubTabs: + New Tab is outside tablist, ArrowLeft/Right moves roving tabIndex, Escape restores focus.
  await ui.getByTestId("repeater-new-tab").click();
  const tablist = ui.locator('[role="tablist"][aria-label="Repeater tabs"]');
  await expect(tablist.getByTestId("repeater-new-tab")).toHaveCount(0);
  const subtabs = tablist.locator('[role="tab"]');
  await expect(subtabs).toHaveCount(2);
  await subtabs.nth(1).focus();
  await ui.keyboard.press("ArrowLeft");
  await expect(subtabs.nth(0)).toBeFocused();
  await expect(subtabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(subtabs.nth(0)).toHaveAttribute("tabindex", "0");
  await expect(subtabs.nth(1)).toHaveAttribute("tabindex", "-1");

  const renameBtn = ui.getByTestId("repeater-rename-tab").first();
  await renameBtn.click();
  await ui.getByTestId("repeater-rename-input").fill("Should Cancel");
  await ui.keyboard.press("Escape");
  await expect(ui.getByTestId("repeater-subtab").first()).not.toContainText("Should Cancel");
  await expect(renameBtn).toBeFocused();

  // Narrow view preserves editor undo history and response view mode across pane toggles.
  const panel = await openSurface(context, extensionId, "sidepanel");
  await panel.getByTestId("tab-repeater").click();
  const host = new URL(server.url).host;
  await rewriteRepeaterEditor(panel, () => ["GET /json HTTP/1.1", `Host: ${host}`, "", ""]);
  await panel.getByTestId("repeater-send").click();
  const panelResp = panel.getByTestId("repeater-response");
  await expect(panelResp).toContainText('"items"');
  await panelResp.getByTestId("view-raw").click();
  await expect(panelResp.getByTestId("view-raw")).toHaveAttribute("aria-pressed", "true");

  const cmContent = panel.getByTestId("repeater-request-editor").locator(".cm-content");
  await cmContent.click();
  await panel.keyboard.insertText("X-Undo-Check: 1\n");
  await expect(panel.getByTestId("repeater-request-editor")).toContainText("X-Undo-Check: 1");

  await panel.getByTestId("repeater-view-response").click();
  await expect(panel.getByTestId("repeater-request")).toBeHidden();
  await expect(panelResp.getByTestId("view-raw")).toHaveAttribute("aria-pressed", "true");

  await panel.getByTestId("repeater-view-request").click();
  await expect(panelResp).toBeHidden();
  await cmContent.click();
  await panel.keyboard.press("ControlOrMeta+z");
  await expect(panel.getByTestId("repeater-request-editor")).not.toContainText("X-Undo-Check: 1");

  await panel.getByTestId("repeater-view-both").click();
  await expect(panelResp.getByTestId("view-raw")).toHaveAttribute("aria-pressed", "true");
});
