import { test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  queueItem,
  startFetch,
} from "./intercept-helpers";

test("scope defaults to attached host and widen-to-all-hosts pauses other hosts", async ({
  context,
  server,
  openUi,
}) => {
  const port = new URL(server.url).port;
  const localhostUrl = `http://localhost:${port}`;
  const target = await openTarget(context, `${localhostUrl}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);

  await expect(ui.getByTestId("scope-banner")).toBeVisible();
  await expect(ui.getByTestId("scope-include-chip")).toHaveText(`^https?://localhost:${port}/`);
  await expect(ui.getByTestId("scope-banner-note")).toContainText(
    "Scope is limited to this site. Widen to all hosts?",
  );

  await enableIntercept(ui, target);
  server.reset();

  // Requests to another host (127.0.0.1) are NOT paused while scoped to localhost.
  await startFetch(target, "other1", `${server.url}/echo?other=1`);
  await pageResult(target, "other1");
  await expect.poll(() => server.received.some((r) => r.path === "/echo?other=1")).toBe(true);
  await expect(queueItem(ui, "other=1")).toHaveCount(0);

  // Clicking "Widen to all hosts" clears include[] so other hosts ARE paused.
  await ui.getByTestId("scope-widen").click();
  await expect(ui.getByTestId("scope-banner")).toHaveCount(0);

  await startFetch(target, "other2", `${server.url}/echo?other=2`);
  await expect(queueItem(ui, "other=2")).toHaveCount(1);
  expect(await isPending(target, "other2")).toBe(true);

  await ui.getByTestId("forward-all-button").click();
  await pageResult(target, "other2");
});
