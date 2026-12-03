import { attachTo, expect, test } from "./fixtures";
import { openSurface } from "./surfaces-helpers";

test("About medallion and version fit the narrow side panel", async ({
  context,
  extensionId,
  openUi,
}) => {
  const dashboard = await openUi();
  await dashboard.getByTestId("tab-settings").click();
  await expect(dashboard.getByTestId("about-version")).toHaveText(/^Darpan v\d+\.\d+\.\d+/);
  await expect(dashboard.getByTestId("about-medallion")).toBeVisible();

  const panel = await openSurface(context, extensionId, "sidepanel");
  await expect(panel.getByTestId("layout-narrow")).toBeVisible();
  await panel.getByTestId("tab-settings").click();

  const version = panel.getByTestId("about-version");
  const medallion = panel.getByTestId("about-medallion");
  await expect(version).toHaveText(/^Darpan v\d+\.\d+\.\d+/);
  await expect(medallion).toBeVisible();
  await expect(medallion).toHaveAttribute("aria-hidden", "true");

  const overflow = await panel
    .getByTestId("settings")
    .evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(overflow).toBe(false);
});

test("Repeater shows its accessible pending status and decorative medallion only while sending", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await ui.getByTestId("tab-repeater").click();
  await ui.getByTestId("repeater-new-tab").click();

  const host = new URL(server.url).host;
  const editor = ui.getByTestId("repeater-request-editor").locator(".cm-content");
  await editor.click();
  await ui.keyboard.press("ControlOrMeta+a");
  await ui.keyboard.press("Delete");
  await ui.keyboard.insertText(`GET /slow HTTP/1.1\nHost: ${host}\n\n`);

  await ui.getByTestId("repeater-send").click();
  const pendingMark = ui.getByTestId("repeater-pending-medallion");
  const pendingStatus = ui.getByTestId("repeater-loading");
  const pendingBadge = ui.getByTestId("repeater-sending-badge");
  await expect(pendingStatus).toBeVisible();
  await expect(pendingStatus).toContainText(/Sending request/i);
  await expect(pendingBadge).toBeVisible();
  await expect(pendingMark).toBeVisible();
  await expect(pendingMark).toHaveAttribute("aria-hidden", "true");
  const animation = await pendingMark.evaluate((el) => getComputedStyle(el).animationName);
  expect(animation).not.toBe("none");

  const response = ui.getByTestId("repeater-response");
  await expect(response).toContainText('"delayed": true', { timeout: 10_000 });
  await expect(pendingStatus).toHaveCount(0);
  await expect(pendingBadge).toHaveCount(0);
  await expect(pendingMark).toHaveCount(0);
});

test("reduced motion keeps the pending medallion static", async ({ context, server, openUi }) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await ui.emulateMedia({ reducedMotion: "reduce" });
  await attachTo(ui, target);
  await ui.getByTestId("tab-repeater").click();
  await ui.getByTestId("repeater-new-tab").click();

  const host = new URL(server.url).host;
  const editor = ui.getByTestId("repeater-request-editor").locator(".cm-content");
  await editor.click();
  await ui.keyboard.press("ControlOrMeta+a");
  await ui.keyboard.press("Delete");
  await ui.keyboard.insertText(`GET /slow HTTP/1.1\nHost: ${host}\n\n`);
  await ui.getByTestId("repeater-send").click();

  const medallion = ui.getByTestId("repeater-pending-medallion");
  const pendingStatus = ui.getByTestId("repeater-loading");
  await expect(pendingStatus).toBeVisible();
  await expect(pendingStatus).toContainText(/Sending request/i);
  await expect(medallion).toBeVisible();
  await expect(medallion).toHaveAttribute("aria-hidden", "true");
  const animation = await medallion.evaluate((el) => getComputedStyle(el).animationName);
  expect(animation).toBe("none");

  await expect(ui.getByTestId("repeater-response")).toContainText('"delayed": true', {
    timeout: 10_000,
  });
});
