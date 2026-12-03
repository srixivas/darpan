import { test, expect } from "./fixtures";
import { attachAndOpenIntercept, openTarget } from "./intercept-helpers";

// A response paused while its body read is stuck can only be failed, never continued. When the
// worker dies there, the page's request must still end rather than hang.
test("killing the service worker mid body read does not leave the page request hanging", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await ui.getByTestId("intercept-responses-all").check();
  await expect(ui.getByTestId("intercept-responses-all")).toBeChecked();
  await ui.waitForTimeout(500);

  // The server never ends this body, so "settled" means the response headers arrived or it failed.
  await target.evaluate(() => {
    const w = window as unknown as { __done?: string };
    fetch("/hang-body").then(
      () => (w.__done = "continued"),
      () => (w.__done = "failed"),
    );
  });
  await expect(ui.getByTestId("queue-item").filter({ hasText: "hang-body" })).toHaveCount(1, {
    timeout: 15_000,
  });

  // Stop the worker as the browser does when it idles or crashes; the debugger stays attached.
  const cdp = await context.newCDPSession(ui);
  await cdp.send("ServiceWorker.enable");
  const versions = await new Promise<Array<{ versionId: string; runningStatus: string }>>((res) => {
    cdp.on("ServiceWorker.workerVersionUpdated", (e) => res(e.versions));
  });
  for (const v of versions) await cdp.send("ServiceWorker.stopWorker", { versionId: v.versionId });

  await expect
    .poll(() => target.evaluate(() => (window as unknown as { __done?: string }).__done ?? null), {
      timeout: 10_000,
    })
    .not.toBeNull();
});
