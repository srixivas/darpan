import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext, Page } from "@playwright/test";
import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  selectItem,
  startFetch,
} from "./intercept-helpers";

// Requires a build with VITE_DARPAN_AI_TEST_HOOKS=1 (npm run test:e2e does this).
const ROW = "/echo?access_token=aitok999&q=1";
const SECRETS = ["aitok999", "aicookie123", "aikey777", "Bearer aiabc", "aibody555"];
const TOKEN = "test-token-not-real";
const ANSWER = "Stub says <b>hello</b>";

type StubHit = { method: string; path: string; headers: Record<string, unknown>; body: string };

/** Stands in for a provider; the extension page reaches it through the test-only base URL. */
async function startStub(mode: "stream" | "hang") {
  const received: StubHit[] = [];
  const open: ServerResponse[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "POST",
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      received.push({
        method: req.method ?? "",
        path: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      if (mode === "hang") {
        open.push(res);
        return;
      }
      res.writeHead(200, { ...cors, "content-type": "text/event-stream" });
      if (req.url?.endsWith("/chat/completions")) {
        const chunk = { choices: [{ delta: { content: ANSWER } }] };
        res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
        return;
      }
      const delta = { type: "content_block_delta", delta: { type: "text_delta", text: ANSWER } };
      res.write(`event: content_block_delta\ndata: ${JSON.stringify(delta)}\n\n`);
      res.write("data: {malformed\n\n");
      res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise<void>((r) => {
        for (const res of open) res.destroy();
        server.close(() => r());
      }),
  };
}

/** Test builds only: point cloud providers at the stub, or (with no URL) only fake the prompt. */
async function setHooks(context: BrowserContext, baseUrl?: string): Promise<void> {
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const hooks = baseUrl === undefined ? { fakePermissions: true } : { baseUrl };
  await sw.evaluate((h) => chrome.storage.local.set({ aiAssistTestHooks: h }), hooks);
}

/** Send stays disabled until the user ticks the review box. */
async function review(ui: Page): Promise<void> {
  await ui.getByTestId("ai-reviewed").check();
  await expect(ui.getByTestId("ai-send")).toBeEnabled();
}

const sessionToken = (ui: Page) =>
  ui.evaluate(
    async () =>
      (await chrome.storage.session.get("aiAssist.token.anthropic"))["aiAssist.token.anthropic"],
  );

const permissionLog = (ui: Page) =>
  ui.evaluate(
    async () =>
      ((await chrome.storage.local.get("aiAssistTestPermissionLog"))[
        "aiAssistTestPermissionLog"
      ] as string[] | undefined) ?? [],
  );

async function sendSecretRequest(target: Page): Promise<void> {
  await target.evaluate(async () => {
    document.cookie = "sid=aicookie123; path=/";
    await fetch("/echo?access_token=aitok999&q=1", {
      method: "POST",
      headers: {
        Authorization: "Bearer aiabc",
        "X-API-Key": "aikey777",
        "Content-Type": "application/json",
      },
      body: '{"user":"bob","password":"aibody555"}',
    });
  });
}

/**
 * Captures the secret request, adds it via "Ask AI", turns the plugin on and previews. `local`
 * picks the Local provider pointed at `local` instead of the default cloud provider.
 */
async function prepare(ui: Page, target: Page, local?: string): Promise<string> {
  await attachTo(ui, target);
  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await historyRow(ui, ROW).click();
  await ui.getByTestId("ai-ask-button").first().click();
  await expect(ui.getByTestId("ai-assist")).toBeVisible();
  await expect(ui.getByTestId("ai-selection")).toContainText("/echo?access_token=");
  if (local !== undefined) {
    await ui.getByTestId("ai-provider").selectOption("local");
    await expect(ui.getByTestId("ai-local-note")).toContainText("stay on this machine");
    await ui.getByTestId("ai-base-url").fill(local);
    await ui.getByTestId("ai-base-url").blur();
  }
  await ui.getByTestId("ai-enable").click();
  await expect(ui.getByTestId("ai-disable")).toBeVisible();
  if (local === undefined) {
    await ui.getByTestId("ai-token").fill(TOKEN);
    await ui.getByTestId("ai-token").blur();
  }
  await ui.getByTestId("ai-preset-explain").click();
  await ui.getByTestId("ai-preview-button").click();
  const preview = await ui.getByTestId("ai-preview").inputValue();
  expect(preview).toContain("<secret-");
  for (const raw of SECRETS) expect(preview).not.toContain(raw);
  return preview;
}

test("disabled AI assist asks for no permission, sends nothing and leaves intercept unchanged", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachAndOpenIntercept(ui, target);
    await enableIntercept(ui, target);
    await startFetch(target, "p", "/echo?ai=off", { method: "POST", body: "a=1" });
    await selectItem(ui, "ai=off");
    expect(await isPending(target, "p")).toBe(true);
    await ui.getByTestId("forward-button").click();
    const res = await pageResult(target, "p");
    expect(res.ok).toBe(true);

    // The AI tab is visible while off, but only as an enable screen: no permission, no token.
    await expect(ui.getByTestId("tab-plugin-ai-assist")).toHaveCount(1);
    await ui.getByTestId("tab-plugin-ai-assist").click();
    await expect(ui.getByTestId("ai-enable")).toBeVisible();
    await expect(ui.getByTestId("ai-enable")).toContainText("Enable Ask AI");
    await expect(ui.getByTestId("ai-provider")).toBeVisible();
    await expect(ui.getByTestId("ai-token")).toHaveCount(0);
    await expect(ui.getByTestId("ai-send")).toBeDisabled();
    // "Ask AI" opens the same screen without asking for anything.
    await ui.getByTestId("tab-history").click();
    await historyRow(ui, "/echo?ai=off").click();
    await ui.getByTestId("ai-ask-button").first().click();
    await expect(ui.getByTestId("ai-enable")).toBeVisible();
    await expect(ui.getByTestId("ai-token")).toHaveCount(0);
    await expect(ui.getByTestId("ai-send")).toBeDisabled();

    expect(await ui.evaluate(async () => (await chrome.permissions.getAll()).origins)).toEqual([]);
    expect(await permissionLog(ui)).toEqual([]);
    expect(await sessionToken(ui)).toBeUndefined();
    expect(stub.received).toEqual([]);
  } finally {
    await stub.close();
  }
});

test("enabled AI assist previews redacted text and sends only that after Send", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    const preview = await prepare(ui, target);

    // Only the chosen provider's origin was asked for; nothing has been sent yet.
    expect(await permissionLog(ui)).toEqual(["request https://api.anthropic.com/*"]);
    expect(stub.received).toEqual([]);
    expect(await sessionToken(ui)).toBe(TOKEN);
    expect(JSON.stringify(await ui.evaluate(() => chrome.storage.local.get(null)))).not.toContain(
      TOKEN,
    );

    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "done");
    expect(stub.received).toHaveLength(1);
    const hit = stub.received[0];
    expect(hit?.path).toBe("/v1/messages");
    expect(hit?.headers["x-api-key"]).toBe(TOKEN);
    expect(hit?.path).not.toContain(TOKEN);
    const sent = JSON.parse(hit?.body ?? "{}") as { messages: { content: string }[] };
    expect(sent.messages[0]?.content).toBe(preview);
    for (const raw of SECRETS) expect(hit?.body).not.toContain(raw);

    // The answer is text: markup in it is shown literally, never rendered.
    await expect(ui.getByTestId("ai-output")).toHaveText(ANSWER);
    await expect(ui.getByTestId("ai-output").locator("b")).toHaveCount(0);
    await expect(ui.getByTestId("ai-status")).toContainText("1 malformed stream event(s) dropped");

    await ui.getByTestId("ai-disable").click();
    await expect(ui.getByTestId("ai-enable")).toBeVisible();
    expect(await permissionLog(ui)).toEqual([
      "request https://api.anthropic.com/*",
      "remove https://api.anthropic.com/*",
    ]);
    expect(await sessionToken(ui)).toBeUndefined();
  } finally {
    await stub.close();
  }
});

test("a paused request is released when the UI closes while an AI send is in flight", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("hang");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await prepare(ui, target);
    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "sending");
    await expect.poll(() => stub.received.length).toBe(1);

    await ui.getByTestId("tab-intercept").click();
    await enableIntercept(ui, target);
    await startFetch(target, "a", "/echo?ai=inflight");
    await expect(ui.getByTestId("queue-item")).toHaveCount(1);
    expect(await isPending(target, "a")).toBe(true);

    await ui.close();

    const seen = await pageResult(target, "a");
    expect(seen.ok).toBe(true);
    expect(server.received.some((r) => r.path === "/echo?ai=inflight")).toBe(true);
  } finally {
    await stub.close();
  }
});

test("Local provider sends the redacted prompt only to the configured localhost server", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    // No base override: the stub is reached through the Local provider's own base URL setting.
    await setHooks(context);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    const preview = await prepare(ui, target, `${stub.baseUrl}/v1`);
    await expect(ui.getByTestId("ai-review-notice")).toContainText("stays on this machine");

    expect(await permissionLog(ui)).toEqual(["request http://127.0.0.1/*"]);
    expect(stub.received).toEqual([]);
    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "done");
    expect(stub.received).toHaveLength(1);
    const hit = stub.received[0];
    expect(hit?.path).toBe("/v1/chat/completions");
    expect(hit?.headers["authorization"]).toBeUndefined();
    const sent = JSON.parse(hit?.body ?? "{}") as { messages: { content: string }[] };
    expect(sent.messages[0]?.content).toBe(preview);
    for (const raw of SECRETS) expect(hit?.body).not.toContain(raw);
    await expect(ui.getByTestId("ai-output")).toHaveText(ANSWER);
  } finally {
    await stub.close();
  }
});

test("Filtered results scope sends what the History filter shows, capped and redacted", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachTo(ui, target);
    await sendSecretRequest(target);
    await target.evaluate(() => fetch("/json?unfiltered=1").then((r) => r.text()));
    await expect(historyRow(ui, "/json?unfiltered=1")).toHaveCount(1);
    await ui.getByTestId("filter-input").fill("/echo");
    await expect(historyRow(ui, "/json?unfiltered=1")).toHaveCount(0);

    await historyRow(ui, ROW).click();
    await ui.getByTestId("ai-ask-button").first().click();
    await expect(ui.getByTestId("ai-scope-filter")).toBeEnabled();
    await expect(ui.getByTestId("ai-scope")).toContainText("Filtered results (1, at most 20)");
    await ui.getByTestId("ai-scope-filter").check();
    await ui.getByTestId("ai-enable").click();
    await ui.getByTestId("ai-token").fill(TOKEN);
    await ui.getByTestId("ai-token").blur();
    await ui.getByTestId("ai-preset-auth-summary").click();
    await ui.getByTestId("ai-preview-button").click();
    await expect(ui.getByTestId("ai-preview-scope")).toContainText("1 of 1 request(s), cap 20");
    const preview = await ui.getByTestId("ai-preview").inputValue();
    expect(preview).toContain("/echo?access_token=");
    expect(preview).not.toContain("unfiltered");
    for (const raw of SECRETS) expect(preview).not.toContain(raw);
    expect(stub.received).toEqual([]);

    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "done");
    const sent = JSON.parse(stub.received[0]?.body ?? "{}") as { messages: { content: string }[] };
    expect(sent.messages[0]?.content).toBe(preview);
  } finally {
    await stub.close();
  }
});

test("the preview is editable: the stub receives exactly the edited text", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    const original = await prepare(ui, target);
    const box = ui.getByTestId("ai-preview");
    await expect(ui.getByTestId("ai-review-notice")).toContainText("redaction is best effort");
    await expect(ui.getByTestId("ai-review-notice")).toHaveAttribute("role", "note");
    await expect(ui.getByTestId("ai-edited-badge")).toHaveCount(0);

    // Send needs the review box, and any change clears it again.
    await expect(ui.getByTestId("ai-send")).toBeDisabled();
    await ui.getByTestId("ai-reviewed").check();
    await expect(ui.getByTestId("ai-send")).toBeEnabled();

    const lines = original.split("\n");
    const drop = lines.findIndex((l) => l.startsWith("Content-Type"));
    expect(drop).toBeGreaterThan(-1);
    const edited = lines.filter((_, i) => i !== drop).join("\n");
    await box.fill(edited);
    await expect(ui.getByTestId("ai-edited-badge")).toBeVisible();
    await expect(ui.getByTestId("ai-reviewed")).not.toBeChecked();
    await expect(ui.getByTestId("ai-send")).toBeDisabled();

    await ui.getByTestId("ai-reset").click();
    await expect(box).toHaveValue(original);
    await box.fill(edited);
    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "done");
    expect(stub.received).toHaveLength(1);
    const sent = JSON.parse(stub.received[0]?.body ?? "{}") as { messages: { content: string }[] };
    expect(sent.messages[0]?.content).toBe(edited);
  } finally {
    await stub.close();
  }
});

test("a secret pasted into the preview blocks Send once and is masked", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    const original = await prepare(ui, target);
    const box = ui.getByTestId("ai-preview");
    await box.fill(`${original}\nAuthorization: Bearer fakepasted.token123abc`);
    await review(ui);
    await ui.getByTestId("ai-send").click();

    await expect(ui.getByTestId("ai-edit-notice")).toContainText(
      "1 value(s) looked like secrets and were masked — review and Send again",
    );
    const masked = await box.inputValue();
    expect(masked).not.toContain("fakepasted");
    expect(masked).toContain("Authorization: Bearer <secret-");
    expect(stub.received).toEqual([]);
    await expect(ui.getByTestId("ai-send")).toBeDisabled();

    await review(ui);
    await ui.getByTestId("ai-send").click();
    await expect(ui.getByTestId("ai-status")).toHaveAttribute("data-status", "done");
    expect(stub.received).toHaveLength(1);
    const sent = JSON.parse(stub.received[0]?.body ?? "{}") as { messages: { content: string }[] };
    expect(sent.messages[0]?.content).toBe(masked);
    expect(stub.received[0]?.body).not.toContain("fakepasted");
  } finally {
    await stub.close();
  }
});

test("excluding a request rebuilds the preview without it", async ({ context, server, openUi }) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await prepare(ui, target);
    await ui.getByTestId("ai-include-0").uncheck();
    await expect(ui.getByTestId("ai-preview-error")).toBeVisible();
    await expect(ui.getByTestId("ai-send")).toBeDisabled();
    await ui.getByTestId("ai-include-0").check();
    await expect(ui.getByTestId("ai-preview")).toHaveValue(/\/echo\?access_token=/);
  } finally {
    await stub.close();
  }
});

test("Ask AI after editing keeps the edit, marks it out of date and blocks Send until rebuilt", async ({
  context,
  server,
  openUi,
}) => {
  const stub = await startStub("stream");
  try {
    await setHooks(context, stub.baseUrl);
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    const original = await prepare(ui, target);
    const edited = `${original}\nmy note`;
    await ui.getByTestId("ai-preview").fill(edited);
    await review(ui);

    await target.evaluate(() => fetch("/echo?second=1").then((r) => r.text()));
    await ui.getByTestId("tab-history").click();
    await expect(historyRow(ui, "/echo?second=1")).toHaveCount(1);
    await historyRow(ui, "/echo?second=1").click();
    await ui.getByTestId("ai-ask-button").first().click();

    await expect(ui.getByTestId("ai-stale")).toContainText("Selection changed");
    await expect(ui.getByTestId("ai-preview")).toHaveValue(edited);
    await expect(ui.getByTestId("ai-send")).toBeDisabled();
    await expect(ui.getByTestId("ai-selection")).toContainText("second=1");

    ui.once("dialog", (d) => void d.accept());
    await ui.getByTestId("ai-rebuild").click();
    await expect(ui.getByTestId("ai-stale")).toHaveCount(0);
    await expect(ui.getByTestId("ai-preview")).toHaveValue(/second=1/);
    await expect(ui.getByTestId("ai-edited-badge")).toHaveCount(0);
    expect(stub.received).toEqual([]);
  } finally {
    await stub.close();
  }
});
