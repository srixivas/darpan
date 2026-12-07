import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";

async function openTarget(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  return page;
}

test("attach, reload, and inspect a JSON response", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.reload();
  await expect(historyRow(ui, "/page")).toHaveCount(1);
  await historyRow(ui, "/json").click();
  const response = ui.getByTestId("detail-response");
  await response.getByTestId("view-pretty").click();
  await expect(response.getByTestId("view-pretty")).toHaveAttribute("aria-pressed", "true");
  await expect(response).toContainText('"items"');
});

test("History row context menu supports keyboard navigation and restores row focus", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?menu=keyboard").then((r) => r.text()));
  const row = historyRow(ui, "/json?menu=keyboard");
  const cell = row.locator(".c-host");
  await cell.focus();
  await ui.keyboard.press("Shift+F10");
  const menu = ui.getByTestId("history-context-menu");
  const item = ui.getByTestId("history-context-repeater");
  await expect(menu).toBeVisible();
  await expect(item).toBeFocused();
  await ui.keyboard.press("ArrowDown");
  await expect(menu.getByTestId("copy-curl-button")).toBeFocused();
  await ui.keyboard.press("Home");
  await expect(item).toBeFocused();
  await ui.keyboard.press("End");
  await ui.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(cell).toBeFocused();

  const filter = ui.getByTestId("filter-input");
  await ui.keyboard.press("ContextMenu");
  await expect(item).toBeFocused();
  await filter.click();
  await expect(menu).toHaveCount(0);
  await expect(filter).toBeFocused();

  await cell.focus();
  await ui.keyboard.press("ContextMenu");
  await expect(item).toBeFocused();
  await ui.keyboard.press("Enter");
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
  await expect(ui.getByTestId("repeater-request-editor")).toContainText("GET /json?menu=keyboard");

  await ui.getByTestId("tab-history").click();
  await cell.focus();
  await ui.keyboard.press("Shift+F10");
  await expect(item).toBeFocused();
  await ui.keyboard.press("Space");
  await expect(ui.getByTestId("tab-repeater")).toHaveAttribute("aria-selected", "true");
});

test("History context menu stays inside a narrow viewport", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 360, height: 720 });
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?menu=narrow").then((r) => r.text()));
  const row = historyRow(ui, "/json?menu=narrow");
  const rowBox = await row.boundingBox();
  if (!rowBox) throw new Error("History row is not visible");
  await row.click({ button: "right", position: { x: rowBox.width - 4, y: 8 } });
  const menu = ui.getByTestId("history-context-menu");
  await expect(menu.getByTestId("history-context-repeater")).toBeFocused();
  const box = await menu.boundingBox();
  if (!box) throw new Error("History context menu is not visible");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await ui.keyboard.press("Escape");
  await expect(row.locator("[tabindex]").first()).toBeFocused();
});

test("Escape pressed the instant the History menu opens still closes it and restores focus", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?menu=instant").then((r) => r.text()));
  const row = historyRow(ui, "/json?menu=instant");
  await expect(row).toHaveCount(1);
  // The observer's microtask runs right after the render commit, before any passive effect, which
  // is as early as a fast key press can arrive on a loaded machine.
  await ui.evaluate(() => {
    const observer = new MutationObserver(() => {
      const item = document.querySelector("[data-testid='history-context-repeater']");
      if (!item || document.activeElement !== item) return;
      observer.disconnect();
      item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await row.click({ button: "right" });
  await expect(ui.getByTestId("history-context-menu")).toHaveCount(0);
  await expect(row.locator("[tabindex]").first()).toBeFocused();
});

test("Escape restores the same History row after new traffic virtualizes it", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/json?menu=first").then((r) => r.text()));
  const row = historyRow(ui, "/json?menu=first");
  await row.locator(".c-host").focus();
  await ui.keyboard.press("Shift+F10");
  await expect(ui.getByTestId("history-context-repeater")).toBeFocused();

  await target.evaluate(() =>
    Promise.all(Array.from({ length: 60 }, (_, i) => fetch(`/json?menu=new-${i}`))),
  );
  await expect(historyRow(ui, "/json?menu=new-59")).toHaveCount(1);
  await expect(row).toHaveCount(0);
  await ui.keyboard.press("Escape");
  await expect(row.locator("[tabindex]").first()).toBeFocused();
});

test("service worker fetches carry the SW badge", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/sw-page`);
  await target.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const ui = await openUi();
  await attachTo(ui, target);
  // Reload so the worker is certainly controlling the page. The worker becomes a capture target
  // asynchronously after the reload and nothing signals when, so ask it to fetch until a
  // captured row shows up (extra fetches are harmless).
  await target.reload();
  const row = historyRow(ui, "/json?from=sw");
  await expect
    .poll(async () => {
      await target.evaluate(async () => {
        await navigator.serviceWorker.ready;
        navigator.serviceWorker.controller?.postMessage("fetch");
      });
      return row.count();
    })
    .toBeGreaterThan(0);
  // sw-page.html also pings the worker itself, so more than one SW fetch may be present.
  const unbadged = row.filter({ hasNot: ui.locator(".badge", { hasText: "SW" }) });
  await expect
    .poll(async () => ({ all: await row.count(), unbadged: await unbadged.count() }))
    .toMatchObject({ unbadged: 0 });
  expect(await row.count()).toBeGreaterThan(0);
});

test("binary response shows in hex view", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate(() => fetch("/binary").then((r) => r.arrayBuffer()));
  await historyRow(ui, "/binary").click();
  const response = ui.getByTestId("detail-response");
  await response.getByTestId("view-hex").click();
  await expect(response).toContainText("00 01 02");
});

test("a small compressed response that decodes past the cap shows its real size and loads on request", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  const length = await target.evaluate(() =>
    fetch("/gzip-large")
      .then((r) => r.text())
      .then((t) => t.length),
  );
  expect(length).toBe(11 * 1024 * 1024);
  await historyRow(ui, "/gzip-large").click();
  const response = ui.getByTestId("detail-response");
  await expect(response).toContainText(/11\.0 MB decoded/);
  await response.getByTestId("load-body").click();
  await expect(response).toContainText(/Showing first 1 MB/);
});

test("POST request body is visible in the raw request view", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  const body = JSON.stringify({ hello: "wörld", n: 42 });
  await target.evaluate(
    (b) =>
      fetch("/echo", { method: "POST", headers: { "content-type": "application/json" }, body: b }),
    body,
  );
  const row = historyRow(ui, "/echo");
  await expect(row).toHaveCount(1);
  await row.click();
  const request = ui.getByTestId("detail-request");
  await request.getByTestId("view-raw").click();
  await expect(request).toContainText('"hello":"wörld"');
  expect(server.received.filter((r) => r.method === "POST" && r.path === "/echo")).toHaveLength(1);
  expect(server.received.find((r) => r.path === "/echo")?.body.toString("utf8")).toBe(body);
});

test("redirect produces a 302 row and a 200 row", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.goto(`${server.url}/redirect`);
  await expect(historyRow(ui, "/redirect")).toHaveCount(1);
  await expect(historyRow(ui, "/redirect").locator(".c-status")).toHaveText("302");
  // The second hop is /json; the attach-time page load above is not captured, so exactly one.
  await expect(historyRow(ui, "/json")).toHaveCount(1);
  await expect(historyRow(ui, "/json").locator(".c-status")).toHaveText("200");
});

test("closing the attached tab reports detached (tab closed)", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.close();
  await expect(ui.getByTestId("session-status")).toHaveText("detached (tab closed)");
});

test("Detach button reports reason user, not tab closed", async ({ context, server, openUi }) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await ui.getByTestId("detach-button").click();
  // Finding: chrome.debugger.onDetach does not override the user-initiated reason.
  await expect(ui.getByTestId("session-status")).toHaveText("detached (detached by user)");
  await expect(ui.getByTestId("attach-button")).toBeVisible();
});

test("UI reconnects after the extension service worker stops", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.reload();
  await expect(historyRow(ui, "/json")).toHaveCount(1);

  // Record every bg-status text so the disconnect is observed, not assumed.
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
  // The worker "close" event does not fire for this stop, so do not wait on it.
  const cdp = await context.newCDPSession(target);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");

  // The UI port reconnects and wakes the worker again.
  await expect
    .poll(() => ui.evaluate(() => (window as unknown as { seen: string[] }).seen))
    .toContain("disconnected");
  await expect(ui.getByTestId("bg-status")).toHaveText(/^connected/);
  // Actual behavior: the session is restored from chrome.storage.session and the debugger stays
  // attached across the worker restart, but history is in worker memory (persistence is P7), so
  // the earlier rows are gone and only traffic after the restart is captured.
  await expect(ui.getByTestId("session-status")).toContainText("attached:");
  // History lives in worker memory, so the restarted worker starts empty.
  await expect(ui.getByTestId("history-row")).toHaveCount(0);
  await target.evaluate(() => fetch("/json?after=restart").then((r) => r.text()));
  await expect(historyRow(ui, "/json?after=restart")).toHaveCount(1);
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
});

test("narrow drawer shows each message as one view with all headers", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await ui.setViewportSize({ width: 420, height: 720 });
  await expect(ui.getByTestId("layout-narrow")).toBeVisible();
  await attachTo(ui, target);
  await target.evaluate(() =>
    fetch("/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    }),
  );
  await historyRow(ui, "/echo").click();
  const request = ui.getByTestId("detail-request");
  await request.getByTestId("view-raw").click();
  await expect(ui.locator(".pane-head")).toHaveCount(0);
  const editor = request.locator(".cm-editor");
  await expect(editor).toHaveCount(1);
  await expect(editor).toContainText(/content-type/i);
  await expect(editor).toContainText('"hello":"world"');
  await expect(request.locator(".cm-gutters")).toBeHidden();
  // Every line is in the DOM and the scroller can reach the end of the document.
  const reach = await editor.locator(".cm-scroller").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
  });
  expect(reach).toBe(true);
  const lines = await editor.locator(".cm-line").allInnerTexts();
  expect(lines.some((l) => /^content-type:/i.test(l))).toBe(true);
});

for (const width of [1280, 800, 640, 420]) {
  test(`history columns stay inside the pane at ${width}px`, async ({
    context,
    server,
    openUi,
  }) => {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await ui.setViewportSize({ width, height: 720 });
    await attachTo(ui, target);
    const long = "x".repeat(500);
    await target.evaluate((q) => fetch(`/echo?${q}`).then((r) => r.text()), long);
    const row = ui
      .getByTestId("history-row")
      .filter({ has: ui.locator(".c-path[title*='/echo?']") });
    await expect(row).toHaveCount(1);
    const m = await ui.evaluate(() => {
      const list = document.querySelector(".history-list") as HTMLElement;
      const scroller = document.querySelector(".vtable-scroll") as HTMLElement;
      const head = document.querySelector(".hhead") as HTMLElement;
      const first = document.querySelector('[data-testid="history-row"]') as HTMLElement;
      const left = (el: Element) => Math.round(el.getBoundingClientRect().left);
      const cols = [...head.children]
        .filter((c) => getComputedStyle(c).display !== "none")
        .map((c) => ({
          cls: c.className.split(" ")[0],
          head: left(c),
          row: left(first.querySelector(`.${c.className.split(" ")[0]}`) as Element),
        }));
      const path = first.querySelector(".c-path") as HTMLElement;
      return {
        list: { sw: list.scrollWidth, cw: list.clientWidth },
        scroller: { sw: scroller.scrollWidth, cw: scroller.clientWidth },
        path: { sw: path.scrollWidth, cw: path.clientWidth },
        cols,
      };
    });
    expect(m.list.sw).toBeLessThanOrEqual(m.list.cw + 1);
    expect(m.scroller.sw).toBeLessThanOrEqual(m.scroller.cw + 1);
    expect(m.path.sw).toBeGreaterThan(m.path.cw);
    expect(m.cols.length).toBeGreaterThanOrEqual(3);
    for (const c of m.cols) expect(c.row, c.cls).toBe(c.head);
  });
}

test("clipped history cell can be focused and scrolled with the keyboard", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await target.evaluate((q) => fetch(`/echo?${q}`).then((r) => r.text()), "x".repeat(500));
  const row = ui.getByTestId("history-row").filter({ has: ui.locator(".c-path[title*='/echo?']") });
  await expect(row).toHaveCount(1);
  const table = ui.getByTestId("history-table");
  await table.focus();
  await ui.keyboard.press("ArrowDown");
  await expect(row).toHaveAttribute("aria-selected", "true");
  // The full URL is exposed without scrolling: row description and the detail header.
  await expect(row).toHaveAttribute("aria-description", /\/echo\?x{500}$/);
  await expect(ui.getByTestId("detail-url")).toContainText("x".repeat(500));
  const path = row.locator(".c-path");
  await path.focus();
  await expect(path).toBeFocused();
  await ui.keyboard.press("ArrowRight");
  await expect.poll(() => path.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});
