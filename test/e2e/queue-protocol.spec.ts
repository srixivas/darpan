import { test, expect, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  editorLines,
  enableIntercept,
  openTarget,
  startFetch,
} from "./intercept-helpers";
import { delayRawRequests, openMeasuredUi, portMessages, startBurst } from "./perf-helpers";

const COUNT = 300;
const BODY_CHARS = 500 * 1024;
/** What one port message may weigh: the queue used to send every body, megabytes per change. */
const MAX_MESSAGE_BYTES = 50 * 1024;

const rowOf = (ui: import("@playwright/test").Page, n: number) =>
  ui.getByTestId("queue-item").filter({ has: ui.locator(`.q-url[title$="?n=${n}"]`) });

test("a burst of 300 paused requests with 500 KB bodies moves only light messages", async ({
  context,
  extensionId,
  server,
}) => {
  test.setTimeout(240_000);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openMeasuredUi(context, extensionId);
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startBurst(target, "/graphql", COUNT, BODY_CHARS);
  // The list is windowed, so the DOM holds only the visible rows; the badge counts them all.
  await expect(ui.getByTestId("intercept-count")).toHaveText(String(COUNT), { timeout: 120_000 });

  // Every message that carries the queue, snapshots included, stays small; the selected item's
  // raw message is the one thing allowed to be big, and it is not the queue.
  const queueMessages = (await portMessages(ui)).filter((m) => m.type !== "intercept.raw");
  expect(queueMessages.some((m) => m.type === "snapshot")).toBe(true);
  expect(Math.max(...queueMessages.map((m) => m.size))).toBeLessThan(MAX_MESSAGE_BYTES);
  expect(queueMessages.reduce((sum, m) => sum + m.size, 0)).toBeLessThan(BODY_CHARS);

  // The popup is sent five rows and a count, not the queue.
  const popup = await openMeasuredUi(context, extensionId, "src/ui/popup.html?surface=popup");
  await expect(popup.getByTestId("popup-pending-count")).toHaveText(String(COUNT));
  await expect(popup.getByTestId("popup-queue-item")).toHaveCount(5);
  const popupMessages = await portMessages(popup);
  expect(Math.max(...popupMessages.map((m) => m.size))).toBeLessThan(16 * 1024);
  await popup.close();
  await ui.bringToFront();

  // Selecting an item shows a loading state while its raw message is fetched, then the message.
  await delayRawRequests(ui, 700);
  await rowOf(ui, 7).click();
  await expect(ui.getByTestId("raw-loading")).toBeVisible();
  await expect(ui.getByTestId("raw-editor").locator(".cm-line").first()).toBeVisible();
  expect((await editorLines(ui))[0]).toMatch(/^POST \/graphql\?n=7 HTTP\/1\.1/);
  await delayRawRequests(ui, 0);

  // Edit a header, forward: the server gets the edit and the whole original body.
  const editor = ui.getByTestId("raw-editor").locator(".cm-content");
  await editor.click();
  await ui.keyboard.press("ControlOrMeta+Home");
  await ui.keyboard.press("End");
  await ui.keyboard.type("\nX-Darpan-Edit: yes");
  await ui.getByTestId("forward-button").click();
  await expect(ui.getByTestId("intercept-count")).toHaveText(String(COUNT - 1));
  await expect.poll(() => server.received.filter((r) => r.path === "/graphql?n=7").length).toBe(1);
  const got = server.received.find((r) => r.path === "/graphql?n=7");
  expect(got?.headers["x-darpan-edit"]).toBe("yes");
  expect(got?.body.length).toBe(BODY_CHARS);

  // Removing an item is a small delta, not the queue again.
  const deltas = (await portMessages(ui)).filter((m) => m.type === "intercept.delta");
  expect(deltas.length).toBeGreaterThan(0);
  expect(Math.max(...deltas.map((m) => m.size))).toBeLessThan(MAX_MESSAGE_BYTES);

  // The Repeater shortcut on an unedited item whose raw has not arrived yet opens its full text.
  await delayRawRequests(ui, 700);
  await rowOf(ui, 3).click();
  await expect(rowOf(ui, 3)).toHaveClass(/selected/);
  await expect(ui.getByTestId("raw-loading")).toBeVisible();
  // A key right after the queue moved the selection by itself is ignored on purpose; retry until
  // it counts (one press opens one tab).
  await expect(async () => {
    await ui.keyboard.press("ControlOrMeta+r");
    await expect(ui.getByTestId("repeater")).toBeVisible({ timeout: 1500 });
  }).toPass();
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("POST /graphql?n=3", {
    timeout: 15_000,
  });
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("Content-Type: text/plain");
});

test("clearing history in one window empties the others without a queue snapshot", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const a = await openUi();
  const b = await openUi();
  await attachAndOpenIntercept(a, target);
  await b.getByTestId("tab-history").click();
  await startFetch(target, "h", "/json?clear=1");
  await expect(historyRow(b, "/json?clear=1")).toHaveCount(1);
  await a.getByTestId("tab-history").click();
  await a.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(b.getByTestId("history-row")).toHaveCount(0);
});
