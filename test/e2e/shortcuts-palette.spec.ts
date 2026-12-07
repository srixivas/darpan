import { test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  openTarget,
  pageResult,
  queueItem,
  selectItem,
  startFetch,
} from "./intercept-helpers";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

test("? opens the generated shortcut sheet on History, Intercept, and Repeater; ignored in inputs", async ({
  openUi,
}) => {
  const ui = await openUi();
  await ui.setViewportSize({ width: 1280, height: 720 });

  // History tab
  await ui.getByTestId("tab-history").click();
  await expect(ui.getByTestId("shortcuts-sheet")).toHaveCount(0);
  await ui.keyboard.press("?");
  const sheet = ui.getByTestId("shortcuts-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute("role", "dialog");
  await expect(sheet).toHaveAttribute("aria-modal", "true");
  await expect(sheet).toContainText("Open command palette");
  await expect(sheet).toContainText("Focus history filter");
  await ui.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Typing ? or Mod+K inside an input must do nothing (no sheet or palette opens).
  const filter = ui.getByTestId("filter-input");
  await filter.click();
  await ui.keyboard.press("?");
  await expect(ui.getByTestId("shortcuts-sheet")).toHaveCount(0);
  await ui.keyboard.press(`${MOD}+k`);
  await expect(ui.getByTestId("command-palette")).toHaveCount(0);
  await filter.fill("");

  // Intercept tab
  await ui.getByTestId("tab-intercept").click();
  await ui.keyboard.press("?");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Forward the selected item");
  await ui.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Repeater tab
  await ui.getByTestId("tab-repeater").click();
  await ui.keyboard.press("?");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Send request");
  await ui.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Opening via header button and closing with Escape restores focus to the header button.
  const trigger = ui.getByTestId("shortcuts-button");
  await trigger.click();
  await expect(sheet).toBeVisible();
  await ui.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Command Palette opens via Mod+K, forwards a paused Intercept item, and shows disabled reasons", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 1280, height: 720 });
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  // Open via header button when queue is empty: disabled actions show their disabled reason.
  await ui.getByTestId("command-palette-button").click();
  const palette = ui.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  await expect(palette).toHaveAttribute("role", "dialog");
  await expect(palette).toHaveAttribute("aria-modal", "true");

  const input = ui.getByTestId("command-palette-input");
  await expect(input).toBeFocused();
  await input.fill("Drop selected");
  const disabledItem = ui.getByTestId("palette-item-intercept.dropSelected");
  await expect(disabledItem).toBeVisible();
  await expect(disabledItem).toHaveAttribute("aria-disabled", "true");
  const reason = ui.getByTestId("palette-reason-intercept.dropSelected");
  await expect(reason).toBeVisible();
  expect((await reason.textContent())?.trim().length).toBeGreaterThan(0);

  // Pressing Enter on a disabled item must not close the palette.
  await ui.keyboard.press("Enter");
  await expect(palette).toBeVisible();
  await ui.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  // Pause a real request, open Command Palette with Mod+K, search "Forward", press Enter.
  await startFetch(target, "pal", "/echo?palette=1");
  await expect(queueItem(ui, "palette=1")).toHaveCount(1);
  await selectItem(ui, "palette=1");
  await ui.getByTestId("tab-intercept").focus();

  await ui.keyboard.press(`${MOD}+k`);
  await expect(palette).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill("Forward");

  const forwardOpt = ui.getByTestId("palette-item-intercept.forward");
  await expect(forwardOpt).toBeVisible();
  await expect(forwardOpt).toHaveAttribute("aria-selected", "true");
  await ui.keyboard.press("Enter");

  // Palette closes and the test server actually receives the forwarded request.
  await expect(palette).toHaveCount(0);
  await expect(queueItem(ui, "palette=1")).toHaveCount(0);
  const res = await pageResult(target, "pal");
  expect(res.ok).toBe(true);
  expect(server.received.some((r) => r.path === "/echo?palette=1")).toBe(true);
});
