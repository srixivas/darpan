import type { Page } from "@playwright/test";
import { attachTo, expect, historyRow, test } from "./fixtures";
import { openTarget } from "./intercept-helpers";

const ROW = "/echo?access_token=llmtok999&q=1";
const SECRETS = ["llmcookie123", "llmtok999", "llmkey777", "Bearer llmabc", "llmbody555"];

async function sendSecretRequest(target: Page): Promise<void> {
  await target.evaluate(async () => {
    document.cookie = "sid=llmcookie123; path=/";
    await fetch("/echo?access_token=llmtok999&q=1", {
      method: "POST",
      headers: { Authorization: "Bearer llmabc", "X-API-Key": "llmkey777" },
      body: '{"user":"bob","password":"llmbody555"}',
    });
  });
}

async function openDialog(ui: Page): Promise<void> {
  await historyRow(ui, ROW).click();
  await ui.getByTestId("copy-llm-button").click();
  await expect(ui.getByTestId("llm-dialog")).toBeVisible();
}

test("Copy for LLM previews and copies redacted text with no raw secret", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await openDialog(ui);

  await ui.getByTestId("llm-question").fill("Is the session handling safe?");
  const preview = await ui.getByTestId("llm-preview").inputValue();
  await ui.getByTestId("llm-copy").click();
  await expect(ui.getByTestId("llm-status")).toHaveText("Copied");
  await ui.bringToFront();
  const clip = await ui.evaluate(() => navigator.clipboard.readText());

  expect(clip).toBe(preview);
  for (const raw of SECRETS) expect(clip).not.toContain(raw);
  expect(clip).toContain("<secret-1>");
  expect(clip).toContain("Authorization: Bearer <secret-");
  expect(clip).toContain("q=1");
  expect(clip.endsWith("Is the session handling safe?")).toBe(true);

  // Include secrets: warns, applies to this copy only, and is never stored.
  await ui.getByTestId("llm-secrets").check();
  await expect(ui.getByTestId("llm-secrets-warning")).toBeVisible();
  expect(await ui.getByTestId("llm-preview").inputValue()).toContain("llmcookie123");
  const stored = await ui.evaluate(() => chrome.storage.local.get(null));
  expect(JSON.stringify(stored)).not.toContain("llmcookie123");
  await ui.getByTestId("llm-close").click();
  await ui.getByTestId("copy-llm-button").click();
  await expect(ui.getByTestId("llm-secrets")).not.toBeChecked();
  expect(await ui.getByTestId("llm-preview").inputValue()).not.toContain("llmcookie123");
});

test("a clipboard failure shows a selectable manual-copy fallback", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await ui.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
      configurable: true,
    });
  });
  await openDialog(ui);
  await ui.getByTestId("llm-copy").click();
  await expect(ui.getByTestId("llm-fallback")).toBeVisible();
  const selected = await ui.getByTestId("llm-preview").evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    return t.value.slice(t.selectionStart, t.selectionEnd) === t.value && t.value.length > 0;
  });
  expect(selected).toBe(true);
});

test("open buttons create a tab at the bare chat URL", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await ui.evaluate(() => {
    const calls: unknown[] = [];
    (window as unknown as { __created: unknown[] }).__created = calls;
    chrome.tabs.create = ((props: unknown) => {
      calls.push(props);
      return Promise.resolve({});
    }) as typeof chrome.tabs.create;
  });
  await openDialog(ui);
  for (const id of ["claude", "chatgpt", "gemini"]) await ui.getByTestId(`llm-open-${id}`).click();
  const created = await ui.evaluate(
    () => (window as unknown as { __created: unknown[] }).__created,
  );
  expect(created).toEqual([
    { url: "https://claude.ai/" },
    { url: "https://chatgpt.com/" },
    { url: "https://gemini.google.com/" },
  ]);
});

test("Repeater offers Copy for LLM with redacted text", async ({ context, server, openUi }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await historyRow(ui, ROW).click();
  await ui.getByTestId("send-to-repeater").click();
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await ui.getByTestId("copy-llm-button").click();
  const text = await ui.getByTestId("llm-preview").inputValue();
  expect(text).toContain("POST ");
  for (const raw of SECRETS) expect(text).not.toContain(raw);
});

test("Copy for LLM hides a token echoed encoded, JSON-escaped and in Location", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  const token = "refl/ect+tok en&77";
  await target.evaluate(
    (t) => fetch(`/reflect?access_token=${encodeURIComponent(t)}`).then((r) => r.text()),
    token,
  );
  const row = `/reflect?access_token=${encodeURIComponent(token)}`;
  await expect(historyRow(ui, row)).toHaveCount(1);
  await historyRow(ui, row).click();
  await ui.getByTestId("copy-llm-button").click();
  await ui.getByTestId("llm-copy").click();
  await expect(ui.getByTestId("llm-status")).toHaveText("Copied");
  await ui.bringToFront();
  const clip = await ui.evaluate(() => navigator.clipboard.readText());
  const variants = [
    token,
    encodeURIComponent(token),
    encodeURIComponent(token).toLowerCase(),
    JSON.stringify(token).slice(1, -1),
    JSON.stringify(JSON.stringify({ inner: token })).slice(1, -1),
    "ect+tok",
  ];
  for (const v of variants) expect(clip).not.toContain(v);
  expect(clip).toMatch(/Location: \/landing\?ref=<secret-\d+>/i);
});
