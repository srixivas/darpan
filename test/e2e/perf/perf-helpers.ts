import type { BrowserContext, Page } from "@playwright/test";

type Probe = { longTasks: { start: number; dur: number }[] };

/** Records long tasks (over 50 ms) in every extension page of the context. */
export async function installLongTaskProbe(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const probe: Probe = { longTasks: [] };
    (window as unknown as { __perf: Probe }).__perf = probe;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          probe.longTasks.push({ start: e.startTime, dur: e.duration });
        }
      }).observe({ type: "longtask", buffered: true });
    } catch {
      // Not supported in this context: the test then sees no long tasks and fails its own sanity check.
    }
  });
}

/** Page-clock "now"; `longTasksSince` returns only what ran after it. */
export function pageNow(page: Page): Promise<number> {
  return page.evaluate(() => performance.now());
}

export async function longTasksSince(page: Page, since: number): Promise<number[]> {
  return page.evaluate(
    (s) =>
      (window as unknown as { __perf: Probe }).__perf.longTasks
        .filter((l) => l.start >= s)
        .map((l) => Math.round(l.dur)),
    since,
  );
}

/** Slows the page's main thread by `rate` (4 is a mid-range phone). */
export async function throttleCpu(
  context: BrowserContext,
  page: Page,
  rate: number,
): Promise<void> {
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate });
}

/** Starts about 50 requests per second from `target`; returns a function that stops them. */
export async function startArrivals(target: Page, tag: string): Promise<() => Promise<void>> {
  await target.evaluate((t) => {
    const w = window as unknown as { __arrivals: { id: number; n: number } };
    w.__arrivals = { id: 0, n: 0 };
    w.__arrivals.id = window.setInterval(() => {
      for (let i = 0; i < 5; i++) fetch(`/json?${t}=${w.__arrivals.n++}`).catch(() => undefined);
    }, 100);
  }, tag);
  return () =>
    target.evaluate(() => {
      clearInterval((window as unknown as { __arrivals: { id: number } }).__arrivals.id);
    });
}

/** Fires `n` fetches without awaiting them (they stay paused while Intercept is on). */
export function fire(target: Page, n: number, tag: string): Promise<void> {
  return target.evaluate(
    ([count, t]) => {
      for (let i = 0; i < count; i++) fetch(`/json?${t}=${i}`).catch(() => undefined);
    },
    [n, tag] as const,
  );
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
};
