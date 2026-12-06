import type { Page } from "@playwright/test";
import { test, expect, attachTo, historyRow } from "./fixtures";
import {
  attachAndOpenIntercept,
  openTarget,
  pageResult,
  rewriteEditor,
  selectItem,
  setToggle,
  startFetch,
  waitUntilPausing,
} from "./intercept-helpers";

const MB = 1024 * 1024;

/** The same server on `localhost`, a different origin from the page (127.0.0.1), as in GraphQL calls. */
const crossOrigin = (serverUrl: string, path: string): string =>
  `${serverUrl.replace("127.0.0.1", "localhost")}${path}`;

const post = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };

type Delivered = { text: string; encoding: string | null; length: string | null };

/** Starts a cross-origin POST and keeps what the page got, framing headers included. */
async function startDelivered(page: Page, url: string): Promise<void> {
  await page.evaluate(
    ([u, init]) => {
      (window as unknown as { __d: Promise<Delivered> }).__d = fetch(u, init).then(async (r) => ({
        text: await r.text(),
        encoding: r.headers.get("content-encoding"),
        length: r.headers.get("content-length"),
      }));
    },
    [url, post] as const,
  );
}

const delivered = (page: Page): Promise<Delivered> =>
  page.evaluate(() => (window as unknown as { __d: Promise<Delivered> }).__d);

for (const [codec, path] of [
  ["gzip", "/chunked-gzip-json"],
  ["br", "/chunked-br-json"],
] as const) {
  test(`History shows a chunked ${codec} JSON response from a cross-origin POST`, async ({
    context,
    server,
    openUi,
  }) => {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await attachTo(ui, target);
    await startFetch(target, "g", crossOrigin(server.url, path), post);
    expect(await pageResult(target, "g")).toMatchObject({ ok: true, status: 200 });

    await historyRow(ui, path).filter({ hasText: "POST" }).click();
    const response = ui.getByTestId("detail-response");
    await expect(response).toContainText(/"name":\s*"alpha"/);
    await expect(response).not.toContainText(/Body (not loaded|unavailable)/);
  });
}

test("a paused chunked gzip response shows the JSON; an edit is delivered decoded with matching framing", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  // The default scope is the attached host; the cross-origin API is another one.
  await ui.getByTestId("scope-widen").click();
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-gzip-json"));
  await selectItem(ui, "/chunked-gzip-json");
  const detail = ui.getByTestId("intercept-detail");
  await expect(detail).toContainText('"name":"alpha"');
  await expect(detail).not.toContainText("not loaded");
  await rewriteEditor(ui, (lines) => lines.map((l) => l.replace("alpha", "beta-edited")));
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  const json = JSON.parse(got.text) as { data: { name: string } };
  expect(json.data.name).toBe("beta-edited");
  expect(got.encoding).toBeNull();
  expect(got.length).toBe(String(Buffer.byteLength(got.text)));
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);

  // The history entry of the edited exchange shows the JSON the page received.
  await ui.getByTestId("tab-history").click();
  await historyRow(ui, "/chunked-gzip-json").filter({ hasText: "POST" }).click();
  await expect(ui.getByTestId("detail-response")).toContainText(/beta-edited/);
});

test("a paused chunked br response forwarded unchanged reaches the page intact", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  // The default scope is the attached host; the cross-origin API is another one.
  await ui.getByTestId("scope-widen").click();
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-br-json"));
  await selectItem(ui, "/chunked-br-json");
  await expect(ui.getByTestId("intercept-detail")).toContainText('"name":"alpha"');
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  expect(JSON.parse(got.text)).toEqual({ data: { ok: true, name: "alpha", filler: "" } });
  expect(got.encoding).toBeNull();
  expect(got.length).toBe(String(Buffer.byteLength(got.text)));
});

test("History shows the real size of an over-cap compressed body and loads it anyway", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);
  await startFetch(target, "big", crossOrigin(server.url, "/chunked-gzip-json-large"), post);
  const seen = await pageResult(target, "big");
  expect(seen.ok && seen.text.length).toBeGreaterThan(10 * MB);

  await historyRow(ui, "/chunked-gzip-json-large").filter({ hasText: "POST" }).click();
  const response = ui.getByTestId("detail-response");
  await expect(response).toContainText(/11\.0 MB decoded/);
  await expect(response).not.toContainText("Body unavailable");
  await response.getByTestId("load-body").click();
  await expect(response).toContainText(/"name":\s*"alpha"/);
  await expect(response.getByTestId("load-body")).toHaveCount(0);
});

test("a paused over-cap compressed response is marked too large to edit and still delivered whole", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  // The default scope is the attached host; the cross-origin API is another one.
  await ui.getByTestId("scope-widen").click();
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-gzip-json-large"));
  await selectItem(ui, "/chunked-gzip-json-large");
  await expect(ui.getByTestId("intercept-detail")).toContainText("too large to edit (>10 MB)");
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  expect(got.text.length).toBeGreaterThan(10 * MB);
  expect(got.text.endsWith('"}}')).toBe(true);
  expect(got.encoding).toBeNull();
  expect(got.length).toBe(String(Buffer.byteLength(got.text)));
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});
