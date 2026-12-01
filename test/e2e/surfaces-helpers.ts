import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "./fixtures";

export type Surface = "sidepanel" | "popup";

const PAGES: Record<Surface, { file: string; size: { width: number; height: number } }> = {
  sidepanel: { file: "sidepanel.html", size: { width: 400, height: 700 } },
  popup: { file: "popup.html", size: { width: 600, height: 560 } },
};

/**
 * Loads a surface page by URL in a tab with its real viewport. In a tab the surface's "active
 * tab" is the browser's active tab, so keep the page under test in front (`bringToFront`) while
 * the surface keeps running in the background.
 */
export async function openSurface(
  context: BrowserContext,
  extensionId: string,
  surface: Surface,
): Promise<Page> {
  const { file, size } = PAGES[surface];
  const page = await context.newPage();
  await page.setViewportSize(size);
  await page.goto(`chrome-extension://${extensionId}/src/ui/${file}?surface=${surface}`);
  await expect(
    page.getByTestId("bg-status").or(page.getByTestId("popup-connection")),
  ).toBeVisible();
  return page;
}

/** Runs in the extension service worker. */
export async function inServiceWorker<T>(
  context: BrowserContext,
  fn: () => Promise<T>,
): Promise<T> {
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return sw.evaluate(fn);
}
