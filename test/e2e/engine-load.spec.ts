import { test, expect } from "./fixtures";
import { attachAndOpenIntercept, enableIntercept, openTarget } from "./intercept-helpers";
import { forwardLatency, median, queueMany, startFlood } from "./engine-load-helpers";

// Regression for the intercept engine under load: with hundreds of pauses queued and requests
// still arriving, Forward must reach the server quickly (it used to wait for traffic to quiet).
test("Forward stays responsive with 400 queued and 50 requests a second incoming", async ({
  context,
  server,
  openUi,
}) => {
  test.setTimeout(120_000);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await queueMany(target, 400, "q");
  await expect(ui.getByTestId("forward-all-button")).toContainText("Forward all (400)", {
    timeout: 30_000,
  });
  const stopFlood = await startFlood(target, 50);

  const samples: number[] = [];
  for (let i = 0; i < 10; i++) samples.push(await forwardLatency(ui, () => server.received, i));
  await stopFlood();

  console.log(`forward click-to-server ms: ${samples.map((s) => s.toFixed(0)).join(" ")}`);
  expect(median(samples)).toBeLessThan(150);
});
