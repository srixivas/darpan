import { test, expect, attachTo, historyRow } from "./fixtures";

const SECRET = "bearer-secret-value-8431";

test("authn and unauthn labels show in History, the filter, the detail pane and the Dashboard", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  // Order matters: the cookie is set last so only the third request carries it.
  await target.evaluate(async (secret) => {
    await fetch("/json?kind=plain");
    await fetch("/json?kind=bearer", { headers: { Authorization: `Bearer ${secret}` } });
    document.cookie = "sid_a=1; path=/";
    document.cookie = "sid_b=2; path=/";
    await fetch("/json?kind=cookie");
  }, SECRET);
  await expect(ui.getByTestId("history-row")).toHaveCount(3);

  const pillOf = (kind: string) => historyRow(ui, `kind=${kind}`).getByTestId("auth-pill");
  await expect(pillOf("plain")).toHaveAttribute("data-auth", "unauthn");
  await expect(pillOf("plain")).toContainText("unauthn");
  await expect(pillOf("bearer")).toHaveAttribute("data-auth", "authn");
  await expect(pillOf("bearer")).toHaveAccessibleName("authn: Bearer");
  await expect(pillOf("cookie")).toHaveAccessibleName(/^authn: Cookie \(2\)\. Any cookie counts/);

  // The filter grammar.
  await ui.getByTestId("filter-input").fill("auth:no");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
  await expect(historyRow(ui, "kind=plain")).toHaveCount(1);
  await ui.getByTestId("filter-input").fill("auth:yes");
  await expect(ui.getByTestId("history-row")).toHaveCount(2);
  await ui.getByTestId("filter-input").fill("");

  // The detail pane names the signals without values.
  await historyRow(ui, "kind=bearer").click();
  await expect(ui.getByTestId("detail-auth-signals")).toHaveText("Bearer");

  // No secret anywhere outside the raw request/response views, where headers are expected.
  const outside = async (page: typeof ui): Promise<string> =>
    page.evaluate(() => {
      const root = document.documentElement.cloneNode(true) as HTMLElement;
      root
        .querySelectorAll('[data-testid="detail-request"], [data-testid="detail-response"]')
        .forEach((n) => n.remove());
      return root.outerHTML;
    });
  expect(await outside(ui)).not.toContain(SECRET);

  // Dashboard: counts and the cross-tab.
  await ui.getByTestId("tab-dashboard").click();
  await expect(ui.getByTestId("auth-total-authn")).toContainText("2");
  await expect(ui.getByTestId("auth-total-unauthn")).toContainText("1");
  await expect(ui.getByTestId("auth-cell-authn-2xx")).toHaveText("2");
  await expect(ui.getByTestId("auth-cell-unauthn-2xx")).toHaveText("1");
  expect(await ui.content()).not.toContain(SECRET);

  await ui.getByTestId("auth-cell-unauthn-2xx").click();
  await expect(ui.getByTestId("filter-input")).toHaveValue("auth:no status:2xx");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
  await expect(historyRow(ui, "kind=plain")).toHaveCount(1);

  // Keyboard activation works on the cells.
  await ui.getByTestId("tab-dashboard").click();
  await ui.getByTestId("auth-cell-authn-2xx").focus();
  await ui.keyboard.press("Enter");
  await expect(ui.getByTestId("filter-input")).toHaveValue("auth:yes status:2xx");
  await expect(ui.getByTestId("history-row")).toHaveCount(2);
});
