import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  drainQueue,
  openTarget,
  selectItem,
  setToggle,
  startFetch,
} from "./intercept-helpers";

/** Selects the whole editor line containing `text` using the keyboard. */
async function selectLine(page: Page, editorTestId: string, text: string): Promise<void> {
  await page.getByTestId(editorTestId).locator(".cm-line").filter({ hasText: text }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
}

/** Read-only viewers are not focusable, so select with the mouse and open the context menu. */
async function openMenuByMouse(page: Page, editorTestId: string, text: string): Promise<void> {
  const line = page.getByTestId(editorTestId).locator(".cm-line").filter({ hasText: text });
  await line.click({ clickCount: 3 });
  await line.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
}

async function openHistoryRequest(
  context: Parameters<typeof openTarget>[0],
  serverUrl: string,
  openUi: () => Promise<Page>,
  body: string,
) {
  const target = await openTarget(context, `${serverUrl}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate((b) => fetch("/echo?conv=1", { method: "POST", body: b }), body);
  await historyRow(ui, "/echo?conv=1").click();
  return ui;
}

test("read-only history viewer shows the result popover, Copy copies the full value, Escape closes", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const ui = await openHistoryRequest(context, server.url, openUi, "Y2hhbmdlZA==");
  const request = ui.getByTestId("detail-request");
  await openMenuByMouse(ui, "detail-request", "Y2hhbmdlZA==");
  await ui.keyboard.press("Escape");
  await expect(ui.getByRole("menu")).toHaveCount(0);

  await openMenuByMouse(ui, "detail-request", "Y2hhbmdlZA==");
  await ui.getByRole("menuitem", { name: "Base64 decode" }).click();
  const dialog = ui.getByRole("dialog", { name: "Converted value" });
  await expect(dialog).toContainText("changed");
  await expect(request).toContainText("Y2hhbmdlZA==");
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await ui.evaluate(() => navigator.clipboard.readText())).toBe("changed");
  await ui.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("invalid input opens an error popover without touching the request", async ({
  context,
  server,
  openUi,
}) => {
  const ui = await openHistoryRequest(context, server.url, openUi, "!!not-base64!!");
  await openMenuByMouse(ui, "detail-request", "!!not-base64!!");
  await ui.getByRole("menuitem", { name: "Base64 decode" }).click();
  await expect(ui.getByRole("dialog", { name: "Conversion error" })).toContainText(
    "Conversion failed",
  );
  await expect(ui.getByTestId("detail-request")).toContainText("!!not-base64!!");
});

test("replace in the Intercept editor can be undone", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
  await startFetch(target, "u", "/echo?undo=1", { method: "POST", body: "Y2hhbmdlZA==" });
  await selectItem(ui, "undo=1");

  const editor = ui.getByTestId("raw-editor");
  await selectLine(ui, "raw-editor", "Y2hhbmdlZA==");
  await ui.keyboard.press("Shift+F10");
  await ui.getByRole("menuitem", { name: "Base64 decode" }).click();
  await expect(editor).toContainText("changed");
  await ui.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("Y2hhbmdlZA==");
  await expect(editor).not.toContainText("changed");
  await drainQueue(ui);
});
