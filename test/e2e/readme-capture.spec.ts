import fs from "node:fs/promises";
import path from "node:path";
import { test, expect, attachTo, historyRow } from "./fixtures";
import { openTarget, pageResult, queueItem, startFetch } from "./intercept-helpers";
import { openSurface } from "./surfaces-helpers";
import type { Page } from "@playwright/test";

const ASSETS = path.resolve(import.meta.dirname, "../../docs/assets");

async function capture(page: Page, filename: string): Promise<void> {
  await page.screenshot({ path: path.join(ASSETS, filename) });
}

test.describe("README capture", () => {
  test.skip(
    !process.env.DARPAN_CAPTURE_README,
    "run with npm run capture:readme to rewrite assets",
  );

  test("capture the tour from one synthetic session", async ({
    context,
    server,
    extensionId,
    openUi,
  }) => {
    await fs.mkdir(ASSETS, { recursive: true });
    const localUrl = server.url.replace("127.0.0.1", "localhost");
    await context.setExtraHTTPHeaders({
      "user-agent": "Darpan synthetic browser",
      "sec-ch-ua-platform": '"Synthetic"',
    });
    const target = await openTarget(context, `${localUrl}/page`);
    const dashboard = await openUi();
    await attachTo(dashboard, target);

    // Seed a small, repeatable history on the same attached tab used in every capture.
    await target.evaluate(async () => {
      await fetch("/json?scenario=readme&step=profile");
      await fetch("/echo?scenario=readme&step=profile", {
        method: "POST",
        headers: { "content-type": "application/json", "x-demo": "synthetic" },
        body: '{"item":"profile","enabled":true}',
      });
      await fetch("/json?scenario=readme&step=activity");
      await fetch("/json?scenario=readme&step=settings");
    });
    await expect(historyRow(dashboard, "/echo?scenario=readme&step=profile")).toHaveCount(1);
    const capturedProfile = server.received.find(
      (request) => request.path === "/echo?scenario=readme&step=profile",
    );
    expect(capturedProfile?.headers["user-agent"]).toBe("Darpan synthetic browser");
    expect(capturedProfile?.headers["sec-ch-ua-platform"]).toBe('"Synthetic"');
    const profile = historyRow(dashboard, "/echo?scenario=readme&step=profile");
    const profileUrl = `${localUrl}/echo?scenario=readme&step=profile`;
    await expect(profile).toHaveAttribute("aria-description", profileUrl);
    await profile.click();
    await expect(dashboard.getByTestId("detail-request")).toBeVisible();
    await expect(dashboard.getByTestId("detail-response")).toBeVisible();
    await capture(dashboard, "screenshot-dashboard.png");
    await dashboard.getByTestId("tab-dashboard").click();
    await expect(dashboard.getByTestId("dashboard")).toBeVisible();
    await expect(dashboard.getByTestId("card-total-value")).toHaveText("4");
    await expect(dashboard.getByTestId("rate-chart")).toBeVisible();
    await capture(dashboard, "screenshot-overview.png");

    const sidepanel = await openSurface(context, extensionId, "sidepanel");
    await target.bringToFront();
    await expect(sidepanel.getByTestId("session-status")).toContainText("attached:");
    await sidepanel.getByTestId("tab-history").click();
    const sideProfile = historyRow(sidepanel, "/echo?scenario=readme&step=profile");
    await expect(sideProfile).toHaveAttribute("aria-description", profileUrl);
    await sideProfile.click();
    await expect(sidepanel.getByTestId("detail-drawer")).toBeVisible();
    await capture(sidepanel, "screenshot-sidepanel.png");

    await dashboard.getByTestId("tab-intercept").click();
    await dashboard.getByTestId("intercept-toggle").check();
    await startFetch(target, "readme-paused", "/echo?scenario=readme&step=review", {
      method: "POST",
      headers: { "content-type": "application/json", "x-demo": "synthetic" },
      body: '{"item":"review","enabled":true}',
    });
    await expect(queueItem(dashboard, "step=review")).toHaveCount(1);
    await queueItem(dashboard, "step=review").click();
    await expect(dashboard.getByTestId("raw-editor")).toContainText("POST /echo");

    const popup = await openSurface(context, extensionId, "popup");
    await target.bringToFront();
    await expect(popup.getByTestId("popup-pending-count")).toHaveText("1");
    await expect(popup.getByTestId("popup-queue-item")).toContainText("step=review");
    await capture(popup, "screenshot-popup.png");

    await capture(dashboard, "screenshot-intercept.png");
    await dashboard.getByTestId("forward-button").click();
    await expect(queueItem(dashboard, "step=review")).toHaveCount(0);
    expect(await pageResult(target, "readme-paused")).toMatchObject({ ok: true, status: 200 });

    await dashboard.getByTestId("tab-history").click();
    await expect(dashboard.getByTestId("send-to-repeater")).toBeVisible();
    await dashboard.getByTestId("send-to-repeater").click();
    await expect(dashboard.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
    await expect(dashboard.getByTestId("repeater-request-editor")).toContainText("POST /echo");
    await dashboard.getByTestId("repeater-send").click();
    await expect(dashboard.getByTestId("repeater-response")).toContainText("200");
    await capture(dashboard, "screenshot-repeater.png");
  });
});
