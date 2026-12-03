import type { Page } from "@playwright/test";
import { attachTo, expect, test } from "../fixtures";
import { enableIntercept, openTarget } from "../intercept-helpers";
import { openSurface } from "../surfaces-helpers";
import {
  fire,
  installLongTaskProbe,
  longTasksSince,
  median,
  pageNow,
  startArrivals,
  throttleCpu,
} from "./perf-helpers";

// Stability #74: the UI must stay responsive with a full queue and a steady stream of new
// pauses, on a CPU four times slower than the test machine.
const CPU_RATE = 4;
const QUEUED = 500;
const WINDOW_MS = 10_000;
const SAMPLES = 10;
const LONG_TASK_LIMIT_MS = 100;
const FORWARD_MEDIAN_LIMIT_MS = 150;
// Extra open surfaces may cost up to this factor on top of the limits.
const SURFACES_FACTOR = 1.5;

test.setTimeout(180_000);

const queueLength = async (ui: Page): Promise<number> =>
  Number(
    (await ui
      .getByTestId("intercept-count")
      .textContent({ timeout: 500 })
      .catch(() => "0")) ?? 0,
  );

/** Click-to-effect of Forward: from the pointer going down to the item leaving the DOM. */
async function forwardOnce(ui: Page): Promise<{ ms: number; clickable: boolean }> {
  const first = ui.getByTestId("queue-item").first();
  const id = await first.getAttribute("data-id", { timeout: 10_000 });
  await first.click({ timeout: 10_000 });
  const forward = ui.getByTestId("forward-button");
  const clickable = await forward.click({ trial: true, timeout: 5_000 }).then(
    () => true,
    () => false,
  );
  const ms = ui.evaluate(
    (itemId) =>
      new Promise<number>((resolve) => {
        const button = document.querySelector('[data-testid="forward-button"]');
        let t0 = 0;
        button?.addEventListener("pointerdown", () => (t0 = performance.now()), {
          once: true,
          capture: true,
        });
        const tick = () => {
          const gone = !document.querySelector(`[data-testid="queue-item"][data-id="${itemId}"]`);
          if (t0 > 0 && gone) resolve(performance.now() - t0);
          else requestAnimationFrame(tick);
        };
        tick();
      }),
    id,
  );
  await forward.click({ timeout: 20_000 });
  return { ms: await ms, clickable };
}

for (const withSurfaces of [false, true]) {
  const factor = withSurfaces ? SURFACES_FACTOR : 1;
  test(`full queue under 50 req/s stays responsive${withSurfaces ? " with side panel and dashboard open" : ""}`, async ({
    context,
    server,
    openUi,
    extensionId,
  }) => {
    await installLongTaskProbe(context);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachTo(ui, target);
    await ui.getByTestId("tab-intercept").click();
    if (withSurfaces) {
      const dashboard = await openUi();
      await dashboard.getByTestId("tab-dashboard").click();
      await openSurface(context, extensionId, "sidepanel");
      await target.bringToFront();
    }
    await enableIntercept(ui, target);
    await ui.bringToFront();
    await throttleCpu(context, ui, CPU_RATE);

    await fire(target, QUEUED, "fill");
    await expect.poll(() => queueLength(ui), { timeout: 120_000, intervals: [50] }).toBe(QUEUED);

    const since = await pageNow(ui);
    const stopArrivals = await startArrivals(target, "arrive");
    const started = Date.now();
    const latencies: number[] = [];
    let unclickable = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const sample = await forwardOnce(ui);
      latencies.push(sample.ms);
      if (!sample.clickable) unclickable++;
      // Spread the samples over the window so arrivals keep landing between clicks.
      const wait = ((i + 1) * WINDOW_MS) / SAMPLES - (Date.now() - started);
      if (wait > 0) await ui.waitForTimeout(wait);
    }
    await stopArrivals();

    const longTasks = await longTasksSince(ui, since);
    const worst = Math.max(0, ...longTasks);
    console.log(
      `perf surfaces=${withSurfaces} forwardMedianMs=${Math.round(median(latencies))} ` +
        `forwardMaxMs=${Math.round(Math.max(...latencies))} longTasks=${longTasks.length} ` +
        `longTaskMaxMs=${worst}`,
    );
    expect(unclickable).toBe(0);
    expect(worst).toBeLessThan(LONG_TASK_LIMIT_MS * factor);
    expect(median(latencies)).toBeLessThan(FORWARD_MEDIAN_LIMIT_MS * factor);
  });
}
