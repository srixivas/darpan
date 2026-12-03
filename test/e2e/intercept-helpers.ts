import type { BrowserContext, Locator, Page } from "@playwright/test";
import { attachTo, expect } from "./fixtures";

type PageGlobals = {
  __p?: Record<string, Promise<unknown>>;
  __r?: Record<string, PageResult>;
};

/** What the page saw: the response text, or the error that rejected the fetch. */
export type PageResult = { ok: true; status: number; text: string } | { ok: false; error: string };

export async function openTarget(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

/**
 * Starts a fetch in the page without awaiting it (it may be paused). The promise is kept on
 * `window.__p[key]` and the settled result on `window.__r[key]`.
 */
export async function startFetch(
  page: Page,
  key: string,
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
): Promise<void> {
  await page.evaluate(
    ([k, u, i]) => {
      const w = window as unknown as PageGlobals;
      w.__p ??= {};
      w.__r ??= {};
      const results = w.__r;
      w.__p[k] = fetch(u, i).then(
        async (r) => {
          results[k] = { ok: true, status: r.status, text: await r.text() };
        },
        (e: unknown) => {
          results[k] = { ok: false, error: e instanceof Error ? e.name : String(e) };
        },
      );
    },
    [key, url, init] as const,
  );
}

/** Polls until the page-side fetch has settled and returns what the page saw. */
export async function pageResult(page: Page, key: string): Promise<PageResult> {
  await expect
    .poll(() => page.evaluate((k) => (window as unknown as PageGlobals).__r?.[k] ?? null, key))
    .not.toBeNull();
  return (await page.evaluate(
    (k) => (window as unknown as PageGlobals).__r?.[k],
    key,
  )) as PageResult;
}

/** True while the page-side fetch has not settled. */
export function isPending(page: Page, key: string): Promise<boolean> {
  return page.evaluate((k) => (window as unknown as PageGlobals).__r?.[k] === undefined, key);
}

/** Opens the Intercept tab with the target attached. */
export async function attachAndOpenIntercept(ui: Page, target: Page): Promise<void> {
  await attachTo(ui, target);
  await ui.getByTestId("tab-intercept").click();
  await expect(ui.getByTestId("intercept-toggle")).toBeVisible();
}

/**
 * Clicks a checkbox or radio until the UI settles on `on`. The box is controlled by the
 * background's state, so a broadcast that was already in flight can repaint the old value right
 * after the click and bounce it back; the background still applies the click, so wait for the end
 * state instead of asserting on the instant after the click (which is what `setChecked` does).
 */
export async function setToggle(ui: Page, testId: string, on: boolean): Promise<void> {
  const box = ui.getByTestId(testId);
  if ((await box.isChecked()) !== on) await box.click();
  await expect(box).toBeChecked({ checked: on });
}

/**
 * Turns request interception on and waits until requests are really paused. The checkbox ticks
 * (and the background echoes the setting) before the debugger has enabled the Fetch domain, so a
 * fetch started right after the click can slip through unpaused. Only valid while response
 * interception is off.
 */
export async function enableIntercept(ui: Page, target: Page): Promise<void> {
  await setToggle(ui, "intercept-toggle", true);
  await waitUntilPausing(ui, target);
}

export function queueItem(ui: Page, text: string): Locator {
  return ui.getByTestId("queue-item").filter({ hasText: text });
}

/** Selects the queue item whose URL contains `text` and waits for its editor. */
export async function selectItem(ui: Page, text: string): Promise<void> {
  const item = queueItem(ui, text);
  await expect(item).toHaveCount(1);
  await item.click();
  await expect(item).toHaveClass(/selected/);
  await expect(ui.getByTestId("raw-editor").locator(".cm-line").first()).toBeVisible();
}

export function editorLines(ui: Page): Promise<string[]> {
  // textContent: innerText renders an empty line's <br> as a newline.
  return ui
    .getByTestId("raw-editor")
    .locator(".cm-line")
    .evaluateAll((els) => els.map((e) => e.textContent ?? ""));
}

/** Replaces the whole editor text with `change(currentLines)` by typing it. */
export async function rewriteEditor(
  ui: Page,
  change: (lines: string[]) => string[],
): Promise<void> {
  const lines = change(await editorLines(ui));
  const content = ui.getByTestId("raw-editor").locator(".cm-content");
  await content.click();
  await ui.keyboard.press("ControlOrMeta+a");
  await ui.keyboard.press("Delete");
  await ui.keyboard.type(lines.join("\n"));
  await expect.poll(() => editorLines(ui)).toEqual(lines);
}

/** Forwards every paused item, including ones that arrive while draining. */
export async function drainQueue(ui: Page): Promise<void> {
  const items = ui.getByTestId("queue-item");
  while ((await items.count()) > 0) {
    const first = items.first();
    const id = await first.getAttribute("data-id");
    await first.click();
    await expect(first).toHaveClass(/selected/);
    await ui.getByTestId("forward-button").click();
    await expect(ui.locator(`[data-testid="queue-item"][data-id="${id}"]`)).toHaveCount(0);
  }
}

/**
 * The toggles tick instantly in the UI but the background applies them a moment later, and
 * nothing in the page says when. Probe with a throwaway request until one is actually paused
 * (the queue shows it) rather than let through (it settles), then release it. Only for tests
 * that have exactly one interception stage on.
 */
export async function waitUntilPausing(ui: Page, target: Page): Promise<void> {
  let n = 0;
  await expect
    .poll(async () => {
      const key = `ready${n++}`;
      await startFetch(target, key, `/json?ready=${key}`);
      const item = queueItem(ui, `ready=${key}`);
      await expect
        .poll(async () => (await item.count()) > 0 || !(await isPending(target, key)))
        .toBe(true);
      if ((await item.count()) === 0) return false;
      await item.click();
      await ui.getByTestId("forward-button").click();
      await expect(item).toHaveCount(0);
      return true;
    })
    .toBe(true);
}
