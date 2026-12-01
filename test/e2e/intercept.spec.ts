import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";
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
  setToggle,
  startFetch,
  type PageResult,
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
  await setToggle(ui, "intercept-toggle", true);
  server.reset();

  await startFetch(target, "a", "/echo?edit=1", { method: "POST", body: "a=1" });
  await selectItem(ui, "edit=1");
  await expect(queueItem(ui, "edit=1")).toHaveAttribute("data-stage", "request");
  expect(server.received).toHaveLength(0);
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

test.fixme("selecting an item does not mark it as edited", async ({ context, server, openUi }) => {
  // Product bug: RawEditor compares CodeMirror's LF text with the CRLF raw message, so merely
  // opening an item creates a draft and the queue row shows the edited marker.
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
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
  await setToggle(ui, "intercept-toggle", true);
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
  await setToggle(ui, "intercept-toggle", true);
  server.reset();

  for (const k of ["1", "2", "3"]) await startFetch(target, k, `/echo?all=${k}`);
  await expect(ui.getByTestId("queue-item")).toHaveCount(3);
  await expect(ui.getByTestId("intercept-count")).toHaveText("3");
  await ui.getByTestId("forward-all-button").click();
  // Product bug (see the fixme test below): the auto-selected item is wrongly counted as edited,
  // so Forward all asks which version to send. These are all unedited, so send the originals.
  await ui.getByTestId("bulk-forward-originals").click();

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

  // The scope is sent after a debounce; probe until a /json request is no longer paused.
  let n = 0;
  await expect
    .poll(async () => {
      n++;
      await startFetch(target, `probe${n}`, `/json?probe=${n}`);
      await startFetch(target, `marker${n}`, `/echo?marker=${n}`);
      await expect(queueItem(ui, `marker=${n}`)).toHaveCount(1);
      const probeQueued = await queueItem(ui, `probe=${n}`).count();
      for (const t of [`probe=${n}`, `marker=${n}`]) {
        if ((await queueItem(ui, t).count()) === 0) continue;
        await selectItem(ui, t);
        await ui.getByTestId("forward-button").click();
        await expect(queueItem(ui, t)).toHaveCount(0);
      }
      return probeQueued;
    })
    .toBe(0);
  const last = `probe${n}`;
  expect(await pageResult(target, last)).toMatchObject({ ok: true, status: 200 });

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
    await setToggle(ui, "intercept-toggle", true);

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
  await setToggle(ui, "intercept-toggle", true);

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
  await setToggle(ui, "intercept-toggle", true);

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
  await setToggle(ui, "intercept-toggle", true);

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
  await setToggle(ui, "intercept-responses-toggle", true);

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
  await setToggle(ui, "intercept-responses-toggle", true);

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
  await expect(ui.getByTestId("intercept-responses-toggle")).not.toBeChecked();

  await openEventSource(target, "/sse?flow=1");
  // Requests are on, so the stream's request is paused first; forwarding it must not touch the body.
  await selectItem(ui, "sse?flow=1");
  await ui.getByTestId("forward-button").click();
  await expect.poll(() => sseMessages(target)).toEqual(["hello"]);
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
  await closeEventSource(target);
});

// Playwright's persistent context cannot be launched incognito with an extension loaded, and the
// extension needs "Allow in Incognito" set by hand, so this stays a manual check.
test.skip("incognito windows: attach and intercept work when allowed in incognito", () => {});
