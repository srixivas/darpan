import { test, expect, attachTo, historyRow } from "./fixtures";

test("kind labels show in History, the filters, the detail pane and the Dashboard", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  await target.evaluate(async () => {
    const json = { "content-type": "application/json" };
    await fetch("/graphql?n=q", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ query: "query GetUser { user { id } }", operationName: "GetUser" }),
    });
    await fetch("/graphql?n=m", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        query: "mutation DropUser { dropUser(id: 1) }",
        operationName: "DropUser",
      }),
    });
    await fetch("/echo?n=form", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "a=1&b=2",
    });
    await fetch("/mislabeled");
  });
  await expect(ui.getByTestId("history-row")).toHaveCount(4);

  const pill = (p: string) => historyRow(ui, p).getByTestId("kind-pill");
  await expect(pill("n=q")).toHaveText("GraphQL·query");
  await expect(pill("n=q")).toHaveClass(/pill-graphql/);
  await expect(pill("n=m")).toHaveText("GraphQL·mutation");
  await expect(pill("n=m")).toHaveClass(/pill-gql-mutation/);
  await expect(pill("n=form")).toHaveText("form");
  await expect(pill("n=form")).toHaveClass(/pill-form/);
  await expect(pill("/mislabeled")).toHaveText("html");
  await expect(historyRow(ui, "/mislabeled").getByTestId("mismatch-pill")).toHaveAccessibleName(
    "Type mismatch: declared text/html, looks like json",
  );
  await expect(ui.getByTestId("mismatch-pill")).toHaveCount(1);

  // Filters.
  const filter = ui.getByTestId("filter-input");
  await filter.fill("kind:graphql op:mutation");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
  await expect(historyRow(ui, "n=m")).toHaveCount(1);
  await filter.fill("gql:getu");
  await expect(historyRow(ui, "n=q")).toHaveCount(1);
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
  await filter.fill("has:mismatch");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
  await expect(historyRow(ui, "/mislabeled")).toHaveCount(1);
  await filter.fill("");

  // Detail pane.
  await historyRow(ui, "n=m").click();
  await expect(ui.getByTestId("detail-gql")).toContainText("mutation");
  await expect(ui.getByTestId("detail-gql")).toContainText("DropUser");
  await historyRow(ui, "/mislabeled").click();
  await expect(ui.getByTestId("detail-kind-mismatch")).toContainText(
    "declared text/html, looks like json",
  );

  // Dashboard: counts and a click that filters History.
  await ui.getByTestId("tab-dashboard").click();
  await expect(ui.getByTestId("kind-req-graphql").getByTestId("kind-count")).toHaveText("2");
  await expect(ui.getByTestId("kind-req-form").getByTestId("kind-count")).toHaveText("1");
  await expect(ui.getByTestId("kind-res-json").getByTestId("kind-count")).toHaveText("1");
  await expect(ui.getByTestId("kind-res-html").getByTestId("kind-count")).toHaveText("1");
  await expect(ui.getByTestId("kind-op-unknown")).toContainText("0");
  await expect(ui.getByTestId("kind-op-mutation")).toContainText("1");
  await expect(ui.getByTestId("kind-mismatch")).toContainText("1");
  await ui.getByTestId("kind-op-mutation").click();
  await expect(filter).toHaveValue("kind:graphql op:mutation");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);

  // Keyboard activation works on the segments.
  await ui.getByTestId("tab-dashboard").click();
  await ui.getByTestId("kind-mismatch").focus();
  await ui.keyboard.press("Enter");
  await expect(filter).toHaveValue("has:mismatch");
  await expect(ui.getByTestId("history-row")).toHaveCount(1);
});
