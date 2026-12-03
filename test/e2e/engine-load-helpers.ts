import type { Page } from "@playwright/test";
import { expect } from "./fixtures";

type Received = { path: string }[];

/** Fires `count` fetches at once; each one pauses while Intercept is on. */
export async function queueMany(target: Page, count: number, tag: string): Promise<void> {
  await target.evaluate(
    ([n, t]) => {
      for (let i = 0; i < n; i++) void fetch(`/echo?${t}=${i}`).catch(() => undefined);
    },
    [count, tag] as const,
  );
}

/** Keeps fetching about `perSecond` requests a second until the returned function is called. */
export async function startFlood(target: Page, perSecond: number): Promise<() => Promise<void>> {
  await target.evaluate((rate) => {
    const w = window as unknown as { __flood?: number };
    let n = 0;
    w.__flood = window.setInterval(() => {
      void fetch(`/echo?flood=${n++}`).catch(() => undefined);
    }, 1000 / rate);
  }, perSecond);
  return async () => {
    await target.evaluate(() =>
      window.clearInterval((window as unknown as { __flood?: number }).__flood),
    );
  };
}

/**
 * Time from clicking Forward on the selected item until the server has received its request.
 * The click is dispatched inside the page and the server is polled in a tight loop, so the number
 * is the extension's own latency, not Playwright's.
 */
export async function forwardLatency(
  ui: Page,
  received: () => Received,
  index: number,
): Promise<number> {
  const first = ui.getByTestId("queue-item").nth(index);
  const id = await first.getAttribute("data-id");
  const item = ui.locator(`[data-testid="queue-item"][data-id="${id}"]`);
  const needle = /\/echo\?[a-z]+=\d+/.exec(await item.innerText())?.[0];
  expect(needle).toBeDefined();
  // A busy list can repaint between the click and its effect; click until the item is selected.
  await expect(async () => {
    await item.click({ timeout: 2000 });
    await expect(item).toHaveAttribute("aria-selected", "true", { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  const before = received().filter((r) => r.path === needle).length;
  const start = performance.now();
  await ui.getByTestId("forward-button").evaluate((b) => (b as HTMLButtonElement).click());
  while (received().filter((r) => r.path === needle).length === before) {
    if (performance.now() - start > 5000) throw new Error(`${needle} never reached the server`);
    await new Promise((r) => setTimeout(r, 1));
  }
  return performance.now() - start;
}

export const median = (xs: number[]): number =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
