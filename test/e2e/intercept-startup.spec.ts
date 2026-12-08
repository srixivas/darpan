import { chromium, type BrowserContext, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { attachTo, expect, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  queueItem,
  startFetch,
  waitUntilPausing,
} from "./intercept-helpers";
import { ACK_STORAGE_KEY, CURRENT_ACK_VERSION } from "../../src/shared/responsible-use/ack";

const DIST = path.resolve(import.meta.dirname, "../../dist-e2e");

async function launchWithProfile(userDataDir: string): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate(
    ([key, version]) =>
      chrome.storage.local.set({ [key]: { ackVersion: version, ackedAt: Date.now() } }),
    [ACK_STORAGE_KEY, CURRENT_ACK_VERSION] as const,
  );
  return { context, extensionId: new URL(sw.url()).host };
}

async function openUiPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/ui/index.html`);
  await expect(page.getByTestId("bg-status")).toContainText("connected");
  return page;
}

test("service-worker restart preserves requests wish and shows no resume banner", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  // Stop the service worker (idle/crash restart, not browser startup).
  const cdp = await context.newCDPSession(ui);
  const versionsPromise = new Promise<Array<{ versionId: string }>>((res) => {
    const onUpdated = (e: { versions: Array<{ versionId: string }> }) => {
      if (e.versions.length > 0) {
        cdp.off("ServiceWorker.workerVersionUpdated", onUpdated);
        res(e.versions);
      }
    };
    cdp.on("ServiceWorker.workerVersionUpdated", onUpdated);
  });
  await cdp.send("ServiceWorker.enable");
  const versions = await versionsPromise;
  for (const v of versions) {
    await cdp.send("ServiceWorker.stopWorker", { versionId: v.versionId });
  }

  // Wait for the UI port to reconnect to the restarted service worker.
  await expect(ui.getByTestId("bg-status")).toContainText("connected", { timeout: 10_000 });
  await expect(ui.getByTestId("intercept-toggle")).toBeChecked();
  await expect(ui.getByTestId("resume-intercept-banner")).toHaveCount(0);
});

test("browser restart resets requests to off, preserves scope, and supports Resume and Dismiss", async ({
  server,
}) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "darpan-startup-"));
  try {
    // 1. First browser session: set custom scope and enable request interception.
    {
      const { context, extensionId } = await launchWithProfile(userDataDir);
      try {
        const target = await openTarget(context, `${server.url}/page`);
        const ui = await openUiPage(context, extensionId);
        await attachAndOpenIntercept(ui, target);
        await enableIntercept(ui, target);
        await ui.getByTestId("scope-editor").locator("summary").click();
        await ui.getByTestId("scope-include").fill("127.0.0.1");
        // Wait for the 300ms debounced scope save.
        await ui.waitForTimeout(500);
      } finally {
        await context.close();
      }
    }

    // 2. Second browser session (browser restart): requests must be off, banner shown, scope kept.
    {
      const { context, extensionId } = await launchWithProfile(userDataDir);
      try {
        const target = await openTarget(context, `${server.url}/page`);
        const ui = await openUiPage(context, extensionId);

        const banner = ui.getByTestId("resume-intercept-banner");
        await expect(banner).toBeVisible();
        await expect(banner).toContainText("Resume interception?");

        await ui.getByTestId("tab-intercept").click();
        await expect(ui.getByTestId("intercept-toggle")).not.toBeChecked();

        // Scope survived the browser restart.
        await ui.getByTestId("scope-editor").locator("summary").click();
        await expect(ui.getByTestId("scope-include")).toHaveValue("127.0.0.1");

        // Attach and click Resume: interception turns back on and pauses matching requests.
        await attachTo(ui, target);
        await ui.getByTestId("resume-intercept-btn").click();
        await expect(banner).toHaveCount(0);
        await ui.getByTestId("tab-intercept").click();
        await expect(ui.getByTestId("intercept-toggle")).toBeChecked();
        await waitUntilPausing(ui, target);

        await startFetch(target, "resumed", "/echo?startup=resume");
        await expect(queueItem(ui, "/echo?startup=resume")).toHaveCount(1);
        expect(await isPending(target, "resumed")).toBe(true);
      } finally {
        await context.close();
      }
    }

    // 3. Third browser session: verify Dismiss hides banner and leaves interception off.
    {
      const { context, extensionId } = await launchWithProfile(userDataDir);
      try {
        const target = await openTarget(context, `${server.url}/page`);
        const ui = await openUiPage(context, extensionId);

        const banner = ui.getByTestId("resume-intercept-banner");
        await expect(banner).toBeVisible();
        await ui.getByTestId("dismiss-intercept-btn").click();
        await expect(banner).toHaveCount(0);

        await attachAndOpenIntercept(ui, target);
        await expect(ui.getByTestId("intercept-toggle")).not.toBeChecked();

        await startFetch(target, "dismissed", "/echo?startup=dismiss");
        const result = await pageResult(target, "dismissed");
        expect(result.ok).toBe(true);
        await expect(queueItem(ui, "/echo?startup=dismiss")).toHaveCount(0);
        expect(server.received.some((r) => r.path === "/echo?startup=dismiss")).toBe(true);
      } finally {
        await context.close();
      }
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
