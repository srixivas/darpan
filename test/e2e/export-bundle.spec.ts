import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { attachTo, expect, historyRow, test } from "./fixtures";
import { openTarget } from "./intercept-helpers";

const SECRETS = [
  "bundlecookie123",
  "bundletok999",
  "bundlekey777",
  "Bearer bundleabc",
  "bundlebody555",
];

async function sendTwo(target: Page): Promise<void> {
  await target.evaluate(async () => {
    document.cookie = "sid=bundlecookie123; path=/";
    await fetch("/echo?access_token=bundletok999&q=1", {
      method: "POST",
      headers: { Authorization: "Bearer bundleabc", "X-API-Key": "bundlekey777" },
      body: '{"user":"bob","password":"bundlebody555"}',
    });
    await fetch("/echo?q=2");
  });
}

async function openDialog(ui: Page, rowPath: string): Promise<void> {
  await historyRow(ui, rowPath).click();
  await ui.getByTestId("export-bundle-button").click();
  await expect(ui.getByTestId("bundle-dialog")).toBeVisible();
}

test("exports a redacted, versioned bundle of the filtered exchanges", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendTwo(target);
  await expect(historyRow(ui, "/echo?access_token=bundletok999&q=1")).toHaveCount(1);
  await expect(historyRow(ui, "/echo?q=2")).toHaveCount(1);
  await ui.getByTestId("filter-input").fill("/echo");
  await expect(ui.getByTestId("filter-count")).toContainText("showing 2");

  await openDialog(ui, "/echo?q=2");
  await ui.getByTestId("bundle-scope-filter").check();
  const [download] = await Promise.all([
    ui.waitForEvent("download"),
    ui.getByTestId("bundle-save").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^darpan-bundle-.*\.json$/);
  const text = readFileSync((await download.path()) as string, "utf8");
  const bundle = JSON.parse(text) as {
    format: string;
    version: number;
    redacted: boolean;
    entries: { request: { url: string } }[];
  };
  expect(bundle.format).toBe("darpan-bundle");
  expect(bundle.version).toBe(1);
  expect(bundle.redacted).toBe(true);
  expect(bundle.entries).toHaveLength(2);
  for (const raw of SECRETS) expect(text).not.toContain(raw);
  expect(text).toContain("<secret-");
  expect(text).toContain("q=1");
  await expect(ui.getByTestId("bundle-status")).toContainText("Saved 2");
});

test("exports the selected exchange as Markdown without secrets", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendTwo(target);
  await expect(historyRow(ui, "/echo?access_token=bundletok999&q=1")).toHaveCount(1);
  await openDialog(ui, "/echo?access_token=bundletok999&q=1");
  await ui.getByTestId("bundle-format-markdown").check();
  const [download] = await Promise.all([
    ui.waitForEvent("download"),
    ui.getByTestId("bundle-save").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.md$/);
  const text = readFileSync((await download.path()) as string, "utf8");
  expect(text).toContain("## 1. ` POST");
  for (const raw of SECRETS) expect(text).not.toContain(raw);
});
