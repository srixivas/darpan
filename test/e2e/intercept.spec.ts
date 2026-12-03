import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  drainQueue,
  editorLines,
  isPending,
  openTarget,
  pageResult,
  queueItem,
  rewriteEditor,
  selectItem,
  enableIntercept,
  setToggle,
  startFetch,
  type PageResult,
  waitUntilPausing,
} from "./intercept-helpers";
import { startTestServer } from "../server/server";

type EchoBody = { method: string; path: string; bodyBase64: string };

function echoOf(result: PageResult): EchoBody {
  if (!result.ok) throw new Error(`page fetch failed: ${result.error}`);
  return JSON.parse(result.text) as EchoBody;
}
const decode = (b64: string): string => Buffer.from(b64, "base64").toString("utf8");

test("edited request reaches the server with the new header and body", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "a", "/echo?edit=1", { method: "POST", body: "a=1" });
  await selectItem(ui, "edit=1");
  await expect(queueItem(ui, "edit=1")).toHaveAttribute("data-stage", "request");
  expect(server.received.filter((r) => r.path === "/echo?edit=1")).toHaveLength(0);
  expect(await isPending(target, "a")).toBe(true);

  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan: yes");
    out[out.length - 1] = "a=2";
    return out;
  });
  await ui.getByTestId("forward-button").click();

  const echoed = echoOf(await pageResult(target, "a"));
  expect(decode(echoed.bodyBase64)).toBe("a=2");
  const got = server.received.filter((r) => r.path === "/echo?edit=1");
  expect(got).toHaveLength(1);
  expect(got[0]?.headers["x-darpan"]).toBe("yes");
  expect(got[0]?.body.toString()).toBe("a=2");
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("Base64 decode replaces the selected Intercept editor text", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();
  await startFetch(target, "convert", "/echo?convert=1", { method: "POST", body: "Y2hhbmdlZA==" });
  await selectItem(ui, "convert=1");

  const encodedLine = ui
    .getByTestId("raw-editor")
    .locator(".cm-line")
    .filter({ hasText: "Y2hhbmdlZA==" });
  await encodedLine.click();
  await ui.keyboard.press("Home");
  await ui.keyboard.press("Shift+End");
  await ui.keyboard.press("Shift+F10");
  await ui.getByRole("menuitem", { name: "Base64 decode" }).click();
  await expect(ui.getByTestId("raw-editor")).toContainText("changed");
  await ui.getByTestId("forward-button").click();
  await pageResult(target, "convert");
  const got = server.received.filter((r) => r.path === "/echo?convert=1");
  expect(got).toHaveLength(1);
  expect(got[0]?.body.toString()).toBe("changed");
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("selecting an item does not mark it as edited", async ({ context, server, openUi }) => {
  // Regression: the raw message is CRLF while CodeMirror's text is LF; opening an item must not
  // be mistaken for an edit (no draft, no edited marker).
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await startFetch(target, "e", "/echo?noedit=1");
  await selectItem(ui, "noedit=1");
  await expect(ui.getByRole("img", { name: "edited" })).toHaveCount(0);
  await expect(ui.getByTestId("intercept-detail").locator(".marker")).toHaveCount(0);
  await drainQueue(ui);
});

test("drop rejects the page fetch and nothing reaches the server", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "d", "/echo?drop=1", { method: "POST", body: "x=1" });
  await selectItem(ui, "drop=1");
  await ui.getByTestId("drop-button").click();

  expect(await pageResult(target, "d")).toEqual({ ok: false, error: "TypeError" });
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
  expect(server.received.filter((r) => r.path.startsWith("/echo"))).toHaveLength(0);
});

test("forward all releases every queued request and switches interception off", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  for (const k of ["1", "2", "3"]) await startFetch(target, k, `/echo?all=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(3);
  await expect(ui.getByTestId("intercept-count")).toHaveText("3");
  await ui.getByTestId("forward-all-button").click();
  // Nothing was edited, so no unsent-edits dialog may appear.
  await expect(ui.getByTestId("bulk-forward-originals")).toHaveCount(0);

  for (const k of ["1", "2", "3"]) {
    expect(echoOf(await pageResult(target, k)).path).toBe(`/echo?all=${k}`);
  }
  expect(
    server.received
      .filter((r) => r.path.startsWith("/echo?all="))
      .map((r) => r.path)
      .sort(),
  ).toEqual(["/echo?all=1", "/echo?all=2", "/echo?all=3"]);
  await expect(ui.getByTestId("intercept-toggle")).not.toBeChecked();
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);

  // Off means off: a later request is not paused.
  await startFetch(target, "after", "/echo?all=after");
  expect(echoOf(await pageResult(target, "after")).path).toBe("/echo?all=after");
});

test("scope exclude lets /json through, keeps earlier pauses and skips images by default", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);

  // Default scope: /json is paused too.
  await startFetch(target, "j0", "/json?before=1");
  await selectItem(ui, "before=1");
  // Leave a pause in place while the scope changes: Fetch.enable is re-sent and must keep it.
  await startFetch(target, "keep", "/echo?keep=1");
  await expect(queueItem(ui, "keep=1")).toHaveCount(1);

  await ui.getByTestId("scope-editor").locator("summary").click();
  await ui.getByTestId("scope-exclude").fill("/json");

  // The form sends after a debounce. A second Darpan page seeds its scope form from the
  // background, so it showing the exclude proves the new scope is applied.
  const ui2 = await openUi();
  await ui2.getByTestId("tab-intercept").click();
  await expect(ui2.getByTestId("scope-exclude")).toHaveValue("/json");
  await startFetch(target, "probe", "/json?probe=1");
  expect(await pageResult(target, "probe")).toMatchObject({ ok: true, status: 200 });
  await expect(queueItem(ui, "probe=1")).toHaveCount(0);

  // The pre-existing pauses survived the scope change and are still forwardable.
  await expect(queueItem(ui, "keep=1")).toHaveCount(1);
  await expect(queueItem(ui, "before=1")).toHaveCount(1);
  expect(await isPending(target, "keep")).toBe(true);
  await drainQueue(ui);
  expect(echoOf(await pageResult(target, "keep")).path).toBe("/echo?keep=1");
  expect(await pageResult(target, "j0")).toMatchObject({ ok: true, status: 200 });

  // Images are skipped by default (skip noise): the image reaches the server while a
  // following in-scope request is the only one queued.
  server.reset();
  await target.evaluate(() => {
    const img = new Image();
    img.src = "/binary?img=1";
  });
  await startFetch(target, "m", "/echo?marker=img");
  await expect(queueItem(ui, "marker=img")).toHaveCount(1);
  await expect.poll(() => server.received.some((r) => r.path === "/binary?img=1")).toBe(true);
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
});

test("CORS preflight is never queued but the PUT is", async ({ context, server, openUi }) => {
  const other = await startTestServer({ port: 0 });
  try {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachAndOpenIntercept(ui, target);
    await ui.getByTestId("scope-widen").click();
    await expect(ui.getByTestId("scope-banner")).toHaveCount(0);
    await enableIntercept(ui, target);

    await startFetch(target, "p", `${other.url}/cors`, {
      method: "PUT",
      headers: { "x-custom": "1" },
      body: "put-body",
    });
    // The PUT only exists after the preflight succeeded, so the queue showing it proves the
    // preflight was not held.
    await expect(ui.getByTestId("queue-item")).toHaveCount(1);
    await expect(queueItem(ui, `${other.url}/cors`)).toContainText("PUT");
    expect(other.received.map((r) => r.method)).toEqual(["OPTIONS"]);

    await selectItem(ui, "/cors");
    await ui.getByTestId("forward-button").click();
    const echoed = echoOf(await pageResult(target, "p"));
    expect(echoed.method).toBe("PUT");
    expect(decode(echoed.bodyBase64)).toBe("put-body");
    expect(other.received.map((r) => r.method)).toEqual(["OPTIONS", "PUT"]);
  } finally {
    await other.close();
  }
});

test("closing the Darpan UI releases the paused request and keeps the setting", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);

  await startFetch(target, "r", "/echo?release=1");
  await expect(queueItem(ui, "release=1")).toHaveCount(1);
  expect(await isPending(target, "r")).toBe(true);
  await ui.close();

  expect(echoOf(await pageResult(target, "r")).path).toBe("/echo?release=1");
  // With no UI, nothing may pause: nobody could forward it.
  await startFetch(target, "off", "/echo?release=off");
  expect(echoOf(await pageResult(target, "off")).path).toBe("/echo?release=off");

  // Reopening restores the user's setting and interception works again.
  const ui2 = await openUi();
  await ui2.getByTestId("tab-intercept").click();
  await expect(ui2.getByTestId("session-status")).toContainText("attached:");
  await expect(ui2.getByTestId("intercept-toggle")).toBeChecked();
  await startFetch(target, "again", "/echo?release=again");
  await expect(queueItem(ui2, "release=again")).toHaveCount(1);
  expect(await isPending(target, "again")).toBe(true);
  await drainQueue(ui2);
  expect(echoOf(await pageResult(target, "again")).path).toBe("/echo?release=again");
});

test("a paused request completes after the extension service worker restarts", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await startFetch(target, "sw", "/echo?restart=1");
  await expect(queueItem(ui, "restart=1")).toHaveCount(1);
  expect(await isPending(target, "sw")).toBe(true);

  await ui.evaluate(() => {
    const el = document.querySelector('[data-testid="bg-status"]') as HTMLElement;
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver(() => seen.push(el.textContent ?? "")).observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  const cdp = await context.newCDPSession(target);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");

  expect(echoOf(await pageResult(target, "sw")).path).toBe("/echo?restart=1");
  await expect
    .poll(() => ui.evaluate(() => (window as unknown as { seen: string[] }).seen))
    .toContain("disconnected");
  await expect(ui.getByTestId("bg-status")).toHaveText(/^connected/);
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);

  // The restarted worker resumes the user's setting and still intercepts.
  await expect(ui.getByTestId("intercept-toggle")).toBeChecked();
  await startFetch(target, "post", "/echo?restart=after");
  await expect(queueItem(ui, "restart=after")).toHaveCount(1);
  await drainQueue(ui);
  expect(echoOf(await pageResult(target, "post")).path).toBe("/echo?restart=after");
});

test("copy as curl puts the edited request on the clipboard", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await startFetch(target, "c", "/echo?curl=1", { method: "POST", body: "k=v" });
  await selectItem(ui, "curl=1");
  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan: curl");
    return out;
  });
  await ui.getByTestId("copy-curl-button").click();

  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  await expect(ui.getByTestId("curl-fallback")).toHaveCount(0);
  await ui.bringToFront();
  const text = await ui.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("curl");
  expect(text).toContain(`${server.url}/echo?curl=1`);
  expect(text).toContain("X-Darpan: curl");
  expect(text).toContain("k=v");
  // Copying never sends the request.
  expect(server.received.filter((r) => r.path === "/echo?curl=1")).toHaveLength(0);
  await drainQueue(ui);
  await pageResult(target, "c");
});

test("a flagged request pauses its response while a concurrent request completes", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await setToggle(ui, "intercept-responses-marked", true);

  await startFetch(target, "A", "/echo?resp=A");
  await startFetch(target, "B", "/echo?resp=B");
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);

  await selectItem(ui, "resp=B");
  await ui.getByTestId("forward-button").click();
  await selectItem(ui, "resp=A");
  await ui.getByTestId("intercept-response-checkbox").check();
  await ui.getByTestId("forward-button").click();

  // B is not flagged: it completes untouched while A waits at the response stage.
  expect(echoOf(await pageResult(target, "B")).path).toBe("/echo?resp=B");
  const respA = queueItem(ui, "resp=A");
  await expect(respA).toHaveAttribute("data-stage", "response");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  expect(await isPending(target, "A")).toBe(true);

  await selectItem(ui, "resp=A");
  expect((await editorLines(ui))[0]).toMatch(/^HTTP\/1\.1 200/);
  await rewriteEditor(ui, (lines) => [...lines.slice(0, -1), '{"edited":"yes"}']);
  await ui.getByTestId("forward-button").click();

  const seen = await pageResult(target, "A");
  expect(seen).toMatchObject({ ok: true, status: 200, text: '{"edited":"yes"}' });
  // The request itself reached the server once, unedited.
  expect(server.received.filter((r) => r.path === "/echo?resp=A")).toHaveLength(1);
});

function openEventSource(target: Page, path: string): Promise<void> {
  return target.evaluate((p) => {
    const w = window as unknown as { __es: EventSource; __err: boolean; __msg: string[] };
    w.__err = false;
    w.__msg = [];
    w.__es = new EventSource(p);
    w.__es.onerror = () => (w.__err = true);
    w.__es.onmessage = (e) => w.__msg.push(e.data as string);
  }, path);
}
const sseMessages = (target: Page): Promise<string[]> =>
  target.evaluate(() => (window as unknown as { __msg: string[] }).__msg);
const sseErrored = (target: Page): Promise<boolean> =>
  target.evaluate(() => (window as unknown as { __err: boolean }).__err);
const closeEventSource = (target: Page): Promise<void> =>
  target.evaluate(() => (window as unknown as { __es: EventSource }).__es.close());

test("an event stream is queued unread and flows when forwarded", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await openEventSource(target, "/sse?held=1");
  await selectItem(ui, "sse?held=1");
  await expect(queueItem(ui, "sse?held=1")).toHaveAttribute("data-stage", "response");
  await expect(ui.getByTestId("intercept-detail")).toContainText("streaming response");
  expect(await sseMessages(target)).toEqual([]);
  await ui.getByTestId("forward-button").click();

  // Ledger deviation 1: a stream that was never read is continued, not failed.
  await expect.poll(() => sseMessages(target)).toEqual(["hello"]);
  expect(await sseErrored(target)).toBe(false);
  await closeEventSource(target);
});

test("dropping a held event stream errors the page's EventSource instead of hanging", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await openEventSource(target, "/sse?dropped=1");
  await selectItem(ui, "sse?dropped=1");
  await ui.getByTestId("drop-button").click();

  await expect.poll(() => sseErrored(target)).toBe(true);
  expect(await sseMessages(target)).toEqual([]);
  await closeEventSource(target);
});

test("an event stream flows normally with response interception off", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
  await expect(ui.getByTestId("intercept-responses-marked")).toBeChecked();
  await setToggle(ui, "intercept-responses-off", true);
  await expect(ui.getByTestId("intercept-responses-off")).toBeChecked();
  await expect(ui.getByTestId("intercept-responses-all")).not.toBeChecked();

  await openEventSource(target, "/sse?flow=1");
  // Requests are on, so the stream's request is paused first; forwarding it must not touch the body.
  await selectItem(ui, "sse?flow=1");
  await ui.getByTestId("forward-button").click();
  await expect.poll(() => sseMessages(target)).toEqual(["hello"]);
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
  await closeEventSource(target);
});

test("response intercept radio group switches between Off, Marked only, and All", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  const ui2 = await openUi();
  await ui2.getByTestId("tab-intercept").click();

  const off = ui.getByTestId("intercept-responses-off");
  const marked = ui.getByTestId("intercept-responses-marked");
  const all = ui.getByTestId("intercept-responses-all");

  await expect(ui.getByRole("radiogroup", { name: "Intercept responses" })).toBeVisible();
  // Legacy and new installs default to "marked" (per-item response interception only).
  await expect(marked).toBeChecked();

  await off.check();
  await expect(off).toBeChecked();
  await expect(ui2.getByTestId("intercept-responses-off")).toBeChecked();

  await marked.check();
  await expect(marked).toBeChecked();
  await expect(off).not.toBeChecked();
  await expect(all).not.toBeChecked();
  await expect(ui2.getByTestId("intercept-responses-marked")).toBeChecked();

  await all.check();
  await expect(all).toBeChecked();
  await expect(marked).not.toBeChecked();
  await expect(ui2.getByTestId("intercept-responses-all")).toBeChecked();
  await waitUntilPausing(ui, target);

  await off.check();
  await expect(off).toBeChecked();
  await expect(all).not.toBeChecked();
  await expect(ui2.getByTestId("intercept-responses-off")).toBeChecked();
});

test("per-request response intercept controls are disabled when response mode is Off", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  await setToggle(ui, "intercept-responses-off", true);

  await startFetch(target, "o", "/echo?respoff=1");
  await selectItem(ui, "respoff=1");
  await expect(ui.getByTestId("intercept-response-checkbox")).toBeDisabled();
  await expect(ui.getByTestId("forward-intercept-response-button")).toBeDisabled();
  await expect(ui.getByTestId("forward-intercept-response-button")).toHaveAttribute(
    "title",
    "Response interception is Off; choose Marked only or All",
  );

  await setToggle(ui, "intercept-responses-marked", true);
  await expect(ui.getByTestId("intercept-response-checkbox")).toBeEnabled();
  await expect(ui.getByTestId("forward-intercept-response-button")).toBeEnabled();
  await drainQueue(ui);
  await pageResult(target, "o");
});

test("global response interception: dropping a held response fails the page fetch", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await startFetch(target, "d", "/json?respdrop=1");
  await selectItem(ui, "respdrop=1");
  await expect(queueItem(ui, "respdrop=1")).toHaveAttribute("data-stage", "response");
  await ui.getByTestId("drop-button").click();

  expect(await pageResult(target, "d")).toEqual({ ok: false, error: "TypeError" });
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("a paused 302 response is followed when forwarded", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await startFetch(target, "r", "/redirect");
  await selectItem(ui, "/redirect");
  await expect(queueItem(ui, "/redirect")).toHaveAttribute("data-stage", "response");
  await expect(ui.getByTestId("intercept-detail")).toContainText("Redirect");
  await ui.getByTestId("forward-button").click();

  // The followed hop is a new response, paused in turn.
  await selectItem(ui, "/json");
  await expect(queueItem(ui, "/json")).toHaveAttribute("data-stage", "response");
  await ui.getByTestId("forward-button").click();
  const seen = await pageResult(target, "r");
  expect(seen).toMatchObject({ ok: true, status: 200 });
  expect(seen.ok && seen.text).toContain('"items"');
});

test("editing a 302 response to 200 delivers it without following", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);
  server.reset();

  await startFetch(target, "r", "/redirect");
  await selectItem(ui, "/redirect");
  await rewriteEditor(ui, () => [
    "HTTP/1.1 200 OK",
    "Content-Type: text/plain",
    "",
    "edited-redirect",
  ]);
  await ui.getByTestId("forward-button").click();

  expect(await pageResult(target, "r")).toMatchObject({
    ok: true,
    status: 200,
    text: "edited-redirect",
  });
  expect(server.received.filter((r) => r.path === "/json")).toHaveLength(0);
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("Copy as curl from the History detail", async ({ context, server, openUi }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await startFetch(target, "h", "/echo?histcurl=1", {
    method: "POST",
    headers: { "x-darpan": "hist" },
    body: "h=1",
  });
  await pageResult(target, "h");
  await historyRow(ui, "/echo?histcurl=1").click();
  await ui.getByTestId("copy-curl-button").click();

  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  await ui.bringToFront();
  const text = await ui.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("curl");
  expect(text).toContain(`${server.url}/echo?histcurl=1`);
  expect(text).toContain("x-darpan: hist");
  expect(text).toContain("h=1");
});

test("History marks intercepted and edited requests after an edited forward", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await startFetch(target, "e", "/echo?marks=edit", { method: "POST", body: "a=1" });
  await selectItem(ui, "marks=edit");
  await rewriteEditor(ui, (lines) => [...lines.slice(0, -1), "a=2"]);
  await ui.getByTestId("forward-button").click();
  await startFetch(target, "p", "/echo?marks=plain");
  await selectItem(ui, "marks=plain");
  await ui.getByTestId("forward-button").click();
  await pageResult(target, "e");
  await pageResult(target, "p");

  await ui.getByTestId("tab-history").click();
  const edited = historyRow(ui, "/echo?marks=edit");
  await expect(edited.getByTestId("mark-intercepted")).toBeVisible();
  await expect(edited.getByTestId("mark-edited")).toBeVisible();
  const plain = historyRow(ui, "/echo?marks=plain");
  await expect(plain.getByTestId("mark-intercepted")).toBeVisible();
  await expect(plain.getByTestId("mark-edited")).toHaveCount(0);
});

test("bulk: forward selected, forward matching and the unsent-edits confirm", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  for (const k of ["a", "b", "c"]) await startFetch(target, k, `/echo?bulk=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(3);

  // Forward selected: tick a and b, c stays paused.
  for (const k of ["a", "b"]) {
    await ui.getByRole("checkbox", { name: new RegExp(`bulk=${k} for bulk action`) }).check();
  }
  await ui.getByTestId("forward-selected-button").click();
  for (const k of ["a", "b"])
    expect(echoOf(await pageResult(target, k)).path).toBe(`/echo?bulk=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  expect(await isPending(target, "c")).toBe(true);
  await drainQueue(ui);
  await pageResult(target, "c");

  // Forward matching: only items matching the filter are sent.
  for (const k of ["m1", "m2", "x1"]) await startFetch(target, k, `/echo?sel=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(3);
  await ui.getByTestId("queue-filter").fill("sel=m");
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);
  await ui.getByTestId("forward-matching-button").click();
  for (const k of ["m1", "m2"])
    expect(echoOf(await pageResult(target, k)).path).toBe(`/echo?sel=${k}`);
  await ui.getByTestId("queue-filter").fill("");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  expect(await isPending(target, "x1")).toBe(true);
  await drainQueue(ui);
  await pageResult(target, "x1");

  // Unsent edits: Cancel keeps everything; Forward edited sends the draft, the other as is.
  for (const k of ["e1", "e2"]) await startFetch(target, k, `/echo?conf=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);
  await selectItem(ui, "conf=e1");
  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan: draft");
    return out;
  });
  for (const k of ["e1", "e2"]) {
    await ui.getByRole("checkbox", { name: new RegExp(`conf=${k} for bulk action`) }).check();
  }
  await ui.getByTestId("forward-selected-button").click();
  await expect(ui.getByTestId("bulk-confirm")).toContainText("1 item(s) have unsent edits");
  await ui.getByTestId("bulk-cancel").click();
  await expect(ui.getByTestId("bulk-confirm")).toHaveCount(0);
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);
  expect(server.received.filter((r) => r.path.startsWith("/echo?conf="))).toHaveLength(0);

  await ui.getByTestId("forward-selected-button").click();
  await ui.getByTestId("bulk-forward-edited").click();
  for (const k of ["e1", "e2"]) await pageResult(target, k);
  const sent = server.received.filter((r) => r.path.startsWith("/echo?conf="));
  expect(sent.find((r) => r.path.endsWith("e1"))?.headers["x-darpan"]).toBe("draft");
  expect(sent.find((r) => r.path.endsWith("e2"))?.headers["x-darpan"]).toBeUndefined();
});

test("bulk: forward originals discards the draft", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "o", "/echo?orig=1");
  await selectItem(ui, "orig=1");
  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan: draft");
    return out;
  });
  await ui.getByTestId("forward-all-button").click();
  await ui.getByTestId("bulk-forward-originals").click();
  await pageResult(target, "o");
  const got = server.received.filter((r) => r.path === "/echo?orig=1");
  expect(got).toHaveLength(1);
  expect(got[0]?.headers["x-darpan"]).toBeUndefined();
});

test("shortcut F on the focused queue list forwards the request", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "f", "/echo?key=f");
  await queueItem(ui, "key=f").click();
  await expect(ui.getByRole("listbox", { name: "Paused items" })).toBeFocused();
  // Keys are ignored for a short window after the selection changes; repeating is harmless
  // because the item is gone after the first one lands.
  await expect(async () => {
    await ui.keyboard.press("f");
    expect(server.received.filter((r) => r.path === "/echo?key=f")).toHaveLength(1);
  }).toPass();
  expect(echoOf(await pageResult(target, "f")).path).toBe("/echo?key=f");
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});

test("shortcut D on the focused queue list drops the request", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "d", "/echo?key=d");
  await queueItem(ui, "key=d").click();
  await expect(async () => {
    await ui.keyboard.press("d");
    await expect(ui.getByTestId("queue-item")).toHaveCount(0, { timeout: 500 });
  }).toPass();
  expect(await pageResult(target, "d")).toEqual({ ok: false, error: "TypeError" });
  expect(server.received.filter((r) => r.path === "/echo?key=d")).toHaveLength(0);
});

test("single keys do nothing outside the queue list, and ? opens the shortcut sheet", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);

  await startFetch(target, "k", "/echo?key=none");
  await selectItem(ui, "key=none");
  // Typing in the editor must edit, not forward.
  await ui.getByTestId("raw-editor").locator(".cm-content").click();
  await ui.keyboard.press("f");
  await ui.keyboard.press("d");
  await expect(queueItem(ui, "key=none")).toHaveCount(1);
  expect(await isPending(target, "k")).toBe(true);
  // The typed letters are a malformed header, which Forward rightly refuses; remove them so
  // the final Forward does not depend on where the click put the caret.
  await ui.keyboard.press("Backspace");
  await ui.keyboard.press("Backspace");

  await queueItem(ui, "key=none").click();
  await expect(ui.getByTestId("shortcuts-sheet")).toHaveCount(0);
  await ui.keyboard.press("?");
  await expect(ui.getByTestId("shortcuts-sheet")).toBeVisible();
  await ui.keyboard.press("Escape");
  await expect(ui.getByTestId("shortcuts-sheet")).toHaveCount(0);
  await ui.getByTestId("shortcuts-button").click();
  await expect(ui.getByTestId("shortcuts-sheet")).toBeVisible();
  await ui.getByTestId("shortcuts-close").click();
  await expect(ui.getByTestId("shortcuts-sheet")).toHaveCount(0);

  await ui.getByTestId("forward-button").click();
  await pageResult(target, "k");
});

// Playwright's persistent context cannot be launched incognito with an extension loaded, and the
// extension needs "Allow in Incognito" set by hand, so this stays a manual check.
test.skip("incognito windows: attach and intercept work when allowed in incognito", () => {});

test("a request fired the moment the toggle settles is paused, and the box never bounces", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  const box = ui.getByTestId("intercept-toggle");
  await expect(box).not.toBeChecked();

  // Sample the box on every frame from the click until the toggle settles.
  await ui.evaluate(() => {
    const w = window as unknown as { __samples: boolean[]; __sampling: boolean };
    w.__samples = [];
    w.__sampling = true;
    const el = document.querySelector<HTMLInputElement>('[data-testid="intercept-toggle"]');
    const tick = (): void => {
      if (!w.__sampling) return;
      w.__samples.push(el?.checked ?? false);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await box.click();
  // The control is disabled while Fetch.enable is in flight; enabled and ticked means enforced.
  await expect(box).toBeEnabled();
  await expect(box).toBeChecked();
  await expect(ui.getByTestId("intercept-busy")).toHaveCount(0);
  await startFetch(target, "now", "/echo?immediate=1");

  await expect(queueItem(ui, "immediate=1")).toHaveCount(1);
  expect(await isPending(target, "now")).toBe(true);
  expect(server.received.filter((r) => r.path === "/echo?immediate=1")).toHaveLength(0);

  const samples = await ui.evaluate(() => {
    const w = window as unknown as { __samples: boolean[]; __sampling: boolean };
    w.__sampling = false;
    return w.__samples;
  });
  const firstOn = samples.indexOf(true);
  expect(firstOn).toBeGreaterThanOrEqual(0);
  expect(samples.slice(firstOn)).not.toContain(false);

  await drainQueue(ui);
  expect((await pageResult(target, "now")).ok).toBe(true);
});

test("a double-click on Forward sends one request and leaves the next item paused", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await startFetch(target, "first", "/echo?dbl=first");
  await startFetch(target, "second", "/echo?dbl=second");
  await expect(ui.getByTestId("queue-item")).toHaveCount(2);
  await selectItem(ui, "dbl=first");

  await ui.getByTestId("forward-button").dblclick();
  await pageResult(target, "first");
  await expect(ui.getByTestId("queue-item")).toHaveCount(1);
  // Give a wrongly sent second request time to arrive before asserting it did not.
  await ui.waitForTimeout(500);
  expect(server.received.filter((r) => r.path.startsWith("/echo?dbl="))).toHaveLength(1);
  expect(await isPending(target, "second")).toBe(true);
});
