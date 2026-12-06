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

const ORIGINAL = { data: { ok: true, name: "alpha", filler: "" } };

/** Pauses responses of every host, with the cross-origin API in scope. */
async function pausing(ui: Page, target: Page): Promise<void> {
  await attachAndOpenIntercept(ui, target);
  // The default scope is the attached host; the cross-origin API is another one.
  await ui.getByTestId("scope-widen").click();
  await setToggle(ui, "intercept-responses-all", true);
  await waitUntilPausing(ui, target);
}

for (const [codec, path] of [
  ["gzip", "/chunked-gzip-json"],
  ["br", "/chunked-br-json"],
] as const) {
  test(`an unopened paused ${codec} response is forwarded untouched, still compressed`, async ({
    context,
    server,
    openUi,
  }) => {
    const target = await openTarget(context, `${server.url}/page`);
    const ui = await openUi();
    await pausing(ui, target);

    await startDelivered(target, crossOrigin(server.url, path));
    await selectItem(ui, path);
    await expect(ui.getByTestId("intercept-detail")).toContainText("compressed, not loaded");
    await ui.getByTestId("forward-button").click();

    const got = await delivered(target);
    expect(JSON.parse(got.text)).toEqual(ORIGINAL);
    expect(got.encoding).toBe(codec);
    expect(got.length).toBeNull();
    await expect(ui.getByTestId("queue-item")).toHaveCount(0);
  });
}

test("Load body shows the JSON; forwarded unedited it still arrives untouched", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await pausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-gzip-json"));
  await selectItem(ui, "/chunked-gzip-json");
  await ui.getByTestId("load-body").click();
  await expect(ui.getByTestId("intercept-detail")).toContainText('"name":"alpha"');
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  expect(JSON.parse(got.text)).toEqual(ORIGINAL);
  expect(got.encoding).toBe("gzip");
  expect(got.length).toBeNull();
});

test("Load body then an edit is delivered decoded with matching framing", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await pausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-gzip-json"));
  await selectItem(ui, "/chunked-gzip-json");
  await ui.getByTestId("load-body").click();
  await expect(ui.getByTestId("intercept-detail")).toContainText('"name":"alpha"');
  await rewriteEditor(ui, (lines) => lines.map((l) => l.replace("alpha", "beta-edited")));
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  expect((JSON.parse(got.text) as typeof ORIGINAL).data.name).toBe("beta-edited");
  expect(got.encoding).toBeNull();
  expect(got.length).toBe(String(Buffer.byteLength(got.text)));

  await ui.getByTestId("tab-history").click();
  await historyRow(ui, "/chunked-gzip-json").filter({ hasText: "POST" }).click();
  await expect(ui.getByTestId("detail-response")).toContainText(/beta-edited/);
});

test("a 40 MiB compressed response loaded in Intercept is too large to edit and passes through intact", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await pausing(ui, target);

  await startDelivered(target, crossOrigin(server.url, "/chunked-gzip-json-huge"));
  await selectItem(ui, "/chunked-gzip-json-huge");
  await ui.getByTestId("load-body").click();
  await expect(ui.getByTestId("intercept-detail")).toContainText(/too large to edit/);
  await ui.getByTestId("forward-button").click();

  const got = await delivered(target);
  expect(got.text.length).toBeGreaterThan(40 * MB);
  expect(got.text.endsWith('"}}')).toBe(true);
  expect(got.encoding).toBe("gzip");
  await expect(ui.getByTestId("queue-item")).toHaveCount(0);
});
