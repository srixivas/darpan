import type { Locator, Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";
import { openSurface } from "./surfaces-helpers";
import { contrastRatio } from "../../src/ui/theme/contrast";

const theme = (page: Page) => page.locator("html").getAttribute("data-theme");
const colorScheme = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
const editorBackground = (page: Page) =>
  page
    .locator(".cm-editor")
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
const pillColors = (pill: Locator) =>
  pill.evaluate((el) => {
    const style = getComputedStyle(el);
    const toHex = (rgb: string) =>
      `#${
        rgb
          .match(/\d+/g)
          ?.slice(0, 3)
          .map((value) => Number(value).toString(16).padStart(2, "0"))
          .join("") ?? ""
      }`;
    return [toHex(style.color), toHex(style.backgroundColor)] as const;
  });

async function pick(page: Page, id: string): Promise<void> {
  await page.getByTestId("tab-settings").click();
  await page.getByTestId(`setting-theme-${id}`).check({ force: true });
}

test("theme choice recolours the dashboard, an open side panel and the editors, and persists", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  const side = await openSurface(context, extensionId, "sidepanel");
  await ui.bringToFront();
  await expect.poll(() => theme(ui)).toBe("darpan-dark");

  await attachTo(ui, target);
  await target.reload();
  await historyRow(ui, "/page").click();
  await expect(ui.locator(".cm-editor").first()).toBeVisible();
  const before = await editorBackground(ui);

  await pick(ui, "light");
  await expect.poll(() => theme(ui)).toBe("light");
  await expect.poll(() => theme(side)).toBe("light");
  await expect.poll(() => colorScheme(ui)).toBe("light");
  await ui.getByTestId("tab-history").click();
  await expect.poll(() => editorBackground(ui)).not.toBe(before);

  await ui.reload();
  await expect.poll(() => theme(ui)).toBe("light");
  await pick(ui, "dracula");
  await expect.poll(() => theme(side)).toBe("dracula");
  await expect.poll(() => colorScheme(ui)).toBe("dark");
  await expect.poll(() => colorScheme(side)).toBe("dark");
  const reopened = await openUi();
  await expect.poll(() => theme(reopened)).toBe("dracula");
});

test("follow system honours prefers-color-scheme", async ({ openUi }) => {
  const ui = await openUi();
  await pick(ui, "system");
  await ui.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(ui)).toBe("light");
  await ui.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => theme(ui)).toBe("darpan-dark");
  await ui.reload();
  await ui.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => theme(ui)).toBe("light");
  await ui.getByTestId("tab-settings").click();
  await expect(ui.getByTestId("setting-theme-system")).toBeChecked();
});

test("a stored Light theme is already applied at first paint on every surface", async ({
  context,
  extensionId,
  openUi,
}) => {
  const ui = await openUi();
  await pick(ui, "light");
  await expect.poll(() => ui.evaluate(() => localStorage.getItem("darpan.theme"))).toBe("light");

  for (const file of ["index.html", "popup.html", "sidepanel.html"]) {
    const page = await context.newPage();
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const w = window as unknown as Record<string, string>;
        w["firstPaintBg"] = getComputedStyle(document.body).backgroundColor;
        w["firstPaintTheme"] = document.documentElement.dataset["theme"] ?? "";
      });
    });
    await page.goto(`chrome-extension://${extensionId}/src/ui/${file}`);
    const seen = await page.evaluate(() => {
      const w = window as unknown as Record<string, string>;
      return [w["firstPaintTheme"], w["firstPaintBg"]];
    });
    expect(seen, file).toEqual(["light", "rgb(255, 255, 255)"]);
  }
});

test("monochrome shows status with a symbol", async ({ context, server, openUi }) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await pick(ui, "monochrome");
  await attachTo(ui, target);
  await target.reload();
  const status = historyRow(ui, "/page").locator(".c-status");
  await expect(status).toHaveText("200");
  const symbol = await status
    .locator(".pill")
    .evaluate((el) => getComputedStyle(el, "::before").content);
  expect(symbol).toContain("✓");
});

test("status pill text stays readable across light, dark, high contrast and monochrome", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.reload();
  const pill = historyRow(ui, "/page").locator(".c-status .pill");
  await expect(pill).toBeVisible();

  for (const id of ["darpan-dark", "light", "high-contrast", "monochrome"]) {
    await pick(ui, id);
    await ui.getByTestId("tab-history").click();
    await expect(pill).toBeVisible();
    const [foreground, background] = await pillColors(pill);
    expect(contrastRatio(foreground, background), id).toBeGreaterThanOrEqual(4.5);
  }
});

test("button variants and disabled buttons meet WCAG AA contrast across all 7 profiles", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.reload();
  await historyRow(ui, "/page").click();
  await ui.getByTestId("send-to-repeater").click();

  const allProfiles = [
    "darpan-dark",
    "light",
    "dracula",
    "monochrome",
    "solarized-dark",
    "solarized-light",
    "high-contrast",
  ] as const;

  for (const id of allProfiles) {
    await pick(ui, id);
    await ui.getByTestId("tab-repeater").click();
    const checks: [string, Locator][] = [
      ["primary", ui.getByTestId("repeater-send")],
      ["secondary", ui.getByTestId("copy-curl-button")],
      ["ai", ui.getByTestId("copy-llm-button")],
      ["disabled", ui.getByTestId("repeater-back")],
    ];
    for (const [label, loc] of checks) {
      await expect(loc).toBeVisible();
      const [fg, bg] = await pillColors(loc);
      expect(contrastRatio(fg, bg), `${id} ${label}`).toBeGreaterThanOrEqual(4.5);
    }
    const disabledStyle = await ui.getByTestId("repeater-back").evaluate((el) => {
      const s = getComputedStyle(el);
      return { opacity: s.opacity, borderStyle: s.borderTopStyle };
    });
    expect(disabledStyle, `${id} disabled style`).toEqual({ opacity: "1", borderStyle: "dashed" });
  }
});
