import { test as base, chromium, type BrowserContext, type Page } from "@playwright/test";
import path from "node:path";
import { startTestServer } from "../server/server";

const DIST = path.resolve(import.meta.dirname, "../../dist");

type Fixtures = {
  context: BrowserContext;
  extensionId: string;
  server: Awaited<ReturnType<typeof startTestServer>>;
  openUi: () => Promise<Page>;
};

export const test = base.extend<Fixtures>({
  // channel "chromium" is the new headless mode, which supports extensions without a display.
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(new URL(sw.url()).host);
  },
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, use) => {
    const server = await startTestServer({ port: 0 });
    await use(server);
    await server.close();
  },
  openUi: async ({ context, extensionId }, use) => {
    await use(async () => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/ui/index.html`);
      return page;
    });
  },
});
export { expect } from "@playwright/test";
