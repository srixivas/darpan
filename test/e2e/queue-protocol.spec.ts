import { test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  editorLines,
  enableIntercept,
  openTarget,
} from "./intercept-helpers";
import { openMeasuredUi, portMessages, startBurst } from "./perf-helpers";

const COUNT = 300;
const BODY_CHARS = 200 * 1024;
/** What one port message may weigh: the queue used to send every body, megabytes per change. */
const MAX_MESSAGE_BYTES = 64 * 1024;

test("a burst of 300 large paused requests moves only light messages over the port", async ({
  context,
  extensionId,
  server,
}) => {
  test.setTimeout(180_000);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openMeasuredUi(context, extensionId);
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startBurst(target, "/graphql", COUNT, BODY_CHARS);
  await expect(ui.getByTestId("queue-item")).toHaveCount(COUNT, { timeout: 90_000 });

  const messages = await portMessages(ui);
  // The selected item's raw message is the one thing allowed to be big, and it is not the queue.
  const intercept = messages.filter(
    (m) => m.type.startsWith("intercept.") && m.type !== "intercept.raw",
  );
  expect(intercept.length).toBeGreaterThan(0);
  const largest = Math.max(...intercept.map((m) => m.size));
  expect(largest).toBeLessThan(MAX_MESSAGE_BYTES);
  // Light rows only: the whole burst weighs less than one of the bodies.
  const total = intercept.reduce((sum, m) => sum + m.size, 0);
  expect(total).toBeLessThan(BODY_CHARS);

  // The raw message is fetched for the selected item only, and it is the real one.
  const item = ui.getByTestId("queue-item").filter({ has: ui.locator('.q-url[title$="?n=7"]') });
  await expect(item).toHaveCount(1);
  await item.click();
  await expect(ui.getByTestId("raw-editor").locator(".cm-line").first()).toBeVisible();
  expect((await editorLines(ui))[0]).toMatch(/^POST \/graphql\?n=7 HTTP\/1\.1/);
  const raws = (await portMessages(ui)).filter((m) => m.type === "intercept.raw");
  expect(raws.length).toBeGreaterThan(0);
  expect(raws.length).toBeLessThan(5);

  await ui.getByTestId("forward-button").click();
  await expect(ui.getByTestId("queue-item")).toHaveCount(COUNT - 1);
  await expect.poll(() => server.received.filter((r) => r.path === "/graphql?n=7").length).toBe(1);
  const got = server.received.find((r) => r.path === "/graphql?n=7");
  expect(got?.body.length).toBe(BODY_CHARS);

  // Removing an item is a small delta, not the queue again.
  const after = (await portMessages(ui)).filter((m) => m.type === "intercept.delta");
  expect(Math.max(...after.map((m) => m.size))).toBeLessThan(MAX_MESSAGE_BYTES);
});
