import { test, expect, attachTo, historyRow } from "./fixtures";

const REQUESTS = 2000;
const BODY_BYTES = 200 * 1024;
const BATCH = 20;

test("a 2000-request burst of large bodies keeps history complete while old bodies are evicted", async ({
  context,
  server,
  openUi,
}) => {
  test.setTimeout(240_000);
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  const burst = (from: number, to: number) =>
    target.evaluate(
      async ({ from, to, bytes, batch }) => {
        const payload = "x".repeat(bytes);
        for (let i = from; i < to; i += batch) {
          await Promise.all(
            Array.from({ length: Math.min(batch, to - i) }, (_, k) =>
              fetch(`/echo?n=${i + k}`, { method: "POST", body: payload }).then((r) => r.text()),
            ),
          );
        }
      },
      { from, to, bytes: BODY_BYTES, batch: BATCH },
    );

  await burst(0, REQUESTS);

  // Every request is recorded and none of them dropped to save memory.
  await expect(ui.getByTestId("filter-count")).toContainText(`of ${REQUESTS}`, {
    timeout: 60_000,
  });
  // Old entries lost their bodies to the byte budget but stay listed and open.
  await ui.getByTestId("filter-input").fill("n=0");
  await historyRow(ui, "/echo?n=0").first().click();
  await expect(ui.getByTestId("detail-response")).toContainText("evicted");
});
