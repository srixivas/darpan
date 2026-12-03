import { test, expect } from "./fixtures";
import { ACK_STORAGE_KEY, CURRENT_ACK_VERSION } from "../../src/shared/responsible-use/ack";

test("first-run responsible-use acknowledgement gates attach until accepted", async ({
  context,
  extensionId,
  server,
}) => {
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate(() => chrome.storage.local.clear());

  const target = await context.newPage();
  await target.goto(`${server.url}/json`);

  const ui = await context.newPage();
  await ui.goto(`chrome-extension://${extensionId}/src/ui/index.html`);

  const modal = ui.getByTestId("responsible-use-modal");
  await expect(modal).toBeVisible();
  await expect(modal).toContainText(
    "Darpan is for systems you own or have written permission to test.",
  );

  // Decline keeps session idle and dismisses the modal for now.
  await ui.getByTestId("responsible-use-decline").click();
  await expect(modal).toBeHidden();
  await expect(ui.getByTestId("session-status")).toContainText("detached");

  // Attempting to attach while unacknowledged re-prompts instead of attaching.
  const option = ui.getByTestId("attach-select").locator("option", { hasText: target.url() });
  await expect(option).toHaveCount(1);
  await ui
    .getByTestId("attach-select")
    .selectOption((await option.getAttribute("value")) as string);
  await ui.getByTestId("attach-button").click();

  await expect(modal).toBeVisible();
  await expect(ui.getByTestId("session-status")).toContainText("detached");

  // Accepting stores ackVersion, closes the modal, and allows Attach to succeed.
  await ui.getByTestId("responsible-use-accept").click();
  await expect(modal).toBeHidden();

  const stored = await sw.evaluate(async (key) => {
    const res = await chrome.storage.local.get(key);
    return res[key] as { ackVersion?: unknown; ackedAt?: unknown } | undefined;
  }, ACK_STORAGE_KEY);
  expect(stored?.ackVersion).toBe(CURRENT_ACK_VERSION);
  expect(typeof stored?.ackedAt).toBe("number");

  await ui.getByTestId("attach-button").click();
  await expect(ui.getByTestId("session-status")).toContainText("attached:");
});
