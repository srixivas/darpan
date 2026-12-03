import { test, expect } from "./fixtures";
import {
  attachAndOpenIntercept,
  enableIntercept,
  isPending,
  openTarget,
  pageResult,
  queueItem,
  rewriteEditor,
  selectItem,
  startFetch,
} from "./intercept-helpers";

test("empty public plugin registry leaves intercept pause/edit/forward unchanged", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await enableIntercept(ui, target);
  server.reset();

  await expect(ui.getByTestId("plugin-errors")).toHaveCount(0);

  await startFetch(target, "p", "/echo?plugin=0", { method: "POST", body: "a=1" });
  await selectItem(ui, "plugin=0");
  await expect(queueItem(ui, "plugin=0")).toHaveAttribute("data-stage", "request");
  expect(await isPending(target, "p")).toBe(true);

  await rewriteEditor(ui, (lines) => {
    const out = [...lines];
    out.splice(1, 0, "X-Darpan-Plugin-Test: ok");
    out[out.length - 1] = "a=2";
    return out;
  });
  await ui.getByTestId("forward-button").click();

  const res = await pageResult(target, "p");
  expect(res.ok).toBe(true);
  if (res.ok) {
    const echo = JSON.parse(res.text) as { method: string; path: string; bodyBase64: string };
    expect(echo.method).toBe("POST");
    expect(Buffer.from(echo.bodyBase64, "base64").toString("utf8")).toBe("a=2");
  }
  const hit = server.received.find((r) => r.path === "/echo?plugin=0");
  expect(hit?.headers["x-darpan-plugin-test"]).toBe("ok");
  await expect(ui.getByTestId("plugin-errors")).toHaveCount(0);
});
