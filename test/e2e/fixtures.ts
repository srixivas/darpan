import {
  test as base,
  expect,
  chromium,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import path from "node:path";
import { ACK_STORAGE_KEY, CURRENT_ACK_VERSION } from "../../src/shared/responsible-use/ack";
import { startTestServer } from "../server/server";

const DIST = path.resolve(import.meta.dirname, "../../dist-e2e");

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
    await preAckResponsibleUse(sw);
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
      const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      await preAckResponsibleUse(sw);
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/src/ui/index.html`);
      return page;
    });
  },
});

export async function preAckResponsibleUse(sw: Worker): Promise<void> {
  await sw.evaluate(
    async ({ key, version }) => {
      await chrome.storage.local.set({
        [key]: { ackVersion: version, ackedAt: Date.now() },
      });
    },
    { key: ACK_STORAGE_KEY, version: CURRENT_ACK_VERSION },
  );
}
/** Select the given tab in the attach bar, click Attach and wait for the attached state. */
export async function attachTo(ui: Page, target: Page): Promise<void> {
  const option = ui.getByTestId("attach-select").locator("option", { hasText: target.url() });
  await expect(option).toHaveCount(1);
  await ui
    .getByTestId("attach-select")
    .selectOption((await option.getAttribute("value")) as string);
  await ui.getByTestId("tab-history").click();
  await ui.getByTestId("attach-button").click();
  await expect(ui.getByTestId("session-status")).toContainText("attached:");
}

export function historyRow(ui: Page, pathname: string) {
  return ui.getByTestId("history-row").filter({ has: ui.locator(`.c-path[title$="${pathname}"]`) });
}
export { expect } from "@playwright/test";
