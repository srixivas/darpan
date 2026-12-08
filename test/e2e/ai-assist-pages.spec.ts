import type { BrowserContext, Page, Worker } from "@playwright/test";
import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  selectItem,
  startFetch,
} from "./intercept-helpers";

// Requires a test:e2e build (dist-e2e/, mode "test", VITE_DARPAN_AI_TEST_HOOKS=1).
const KEY = "anthropic-test-key-not-real";

async function worker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
}

/** Fakes the permission prompt (headless cannot answer it); optionally starts with AI assist on. */
async function setup(
  context: BrowserContext,
  opts: { enabled?: boolean; throwInPanel?: boolean } = {},
): Promise<void> {
  const sw = await worker(context);
  await sw.evaluate(async (o) => {
    await chrome.storage.local.set({
      aiAssistTestHooks: { fakePermissions: true, throwInPanel: o.throwInPanel === true },
    });
    if (o.enabled) {
      await chrome.storage.local.set({
        aiAssistTestGranted: ["https://api.anthropic.com/*"],
        "aiAssist.settings": { enabled: true, provider: "anthropic" },
      });
    }
  }, opts);
}

async function openSidePanelPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/src/ui/sidepanel.html`);
  return page;
}

const tokenKeys = (page: Page) =>
  page.evaluate(async () =>
    Object.keys(await chrome.storage.session.get(null)).filter((k) =>
      k.startsWith("aiAssist.token"),
    ),
  );

test("pages stay in sync: a key never follows a provider switch, and off in one page is off in all", async ({
  context,
  server,
  extensionId,
  openUi,
}) => {
  await setup(context);
  const target = await openTarget(context, `${server.url}/page`);
  const a = await openUi();
  const b = await openSidePanelPage(context, extensionId);
  await expect(b.getByTestId("tab-plugin-ai-assist")).toHaveCount(1);

  await attachTo(a, target);
  await target.evaluate(() => fetch("/echo?pages=1").then((r) => r.text()));
  await historyRow(a, "/echo?pages=1").click();
  await a.getByTestId("ai-ask-button").first().click();
  await a.getByTestId("ai-enable").click();
  await a.getByTestId("ai-token").fill(KEY);
  await a.getByTestId("ai-token").blur();

  // Page B follows: the tab appears, on, for the same provider.
  await b.getByTestId("tab-plugin-ai-assist").click();
  await expect(b.getByTestId("ai-disable")).toBeVisible();

  // Off in page A is off in page B: no key left in memory or storage.
  await a.getByTestId("ai-disable").click();
  await expect(b.getByTestId("ai-enable")).toBeVisible();
  await expect(b.getByTestId("ai-token")).toHaveCount(0);
  await expect(b.getByTestId("ai-send")).toBeDisabled();
  expect(await tokenKeys(b)).toEqual([]);

  // Page A types a key for Anthropic again; page B then turns on OpenRouter: B gets no key.
  await a.getByTestId("ai-enable").click();
  await a.getByTestId("ai-token").fill(KEY);
  await a.getByTestId("ai-token").blur();
  await expect(b.getByTestId("ai-token")).toHaveValue(KEY);
  await b.getByTestId("ai-disable").click();
  await b.getByTestId("ai-provider").selectOption("openrouter");
  await b.getByTestId("ai-enable").click();
  await expect(b.getByTestId("ai-token")).toHaveValue("");
  await expect(a.getByTestId("ai-provider")).toHaveValue("openrouter");
  await expect(a.getByTestId("ai-token")).toHaveValue("");
  await expect(b.getByTestId("ai-send")).toBeDisabled();
});

test("a plugin panel that throws leaves the app and the Intercept queue working", async ({
  context,
  server,
  openUi,
}) => {
  await setup(context, { enabled: true, throwInPanel: true });
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "p", "/echo?boundary=1");
  await selectItem(ui, "boundary=1");

  await ui.getByTestId("tab-plugin-ai-assist").click();
  await expect(ui.getByTestId("plugin-tab-error")).toBeVisible();
  await expect(ui.getByTestId("plugin-errors")).toContainText("ai-assist");
  expect(await isPending(target, "p")).toBe(true);

  await ui.getByTestId("tab-intercept").click();
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  await selectItem(ui, "boundary=1");
  await ui.getByTestId("forward-button").click();
  expect((await pageResult(target, "p")).ok).toBe(true);
});

test("the header stays one row at 360px with the AI tab, and arrow keys reach it", async ({
  context,
  extensionId,
}) => {
  await setup(context, { enabled: true });
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto(`chrome-extension://${extensionId}/src/ui/sidepanel.html`);
  const ai = page.getByTestId("tab-plugin-ai-assist");
  await expect(ai).toBeVisible();

  const tabs = page.locator(".app-header [role='tab']");
  const tops = await tabs.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  expect(tops.length).toBeGreaterThan(2);
  for (const top of tops) expect(Math.abs(top - (tops[0] ?? 0))).toBeLessThan(2);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // Arrow keys walk the section tabs into the plugin tab and wrap back around.
  const ids = await tabs.evaluateAll((els) => els.map((el) => el.id));
  const last = ids[ids.length - 2] ?? "";
  await page.locator(`#${last}`).click();
  await page.keyboard.press("ArrowRight");
  await expect(ai).toBeFocused();
  await expect(ai).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(`#${ids[0] ?? ""}`)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(ai).toBeFocused();
});
