import type { Page } from "@playwright/test";
import { test, expect, attachTo } from "./fixtures";

const value = (ui: Page, card: string) => ui.getByTestId(`card-${card}-value`);

/** Sends `n` GETs to `path` from the target page, one after another. */
async function hit(target: Page, path: string, n: number): Promise<void> {
  await target.evaluate(
    async ([p, count]) => {
      for (let i = 0; i < (count as number); i++) await fetch(`${p as string}?i=${i}`);
    },
    [path, n],
  );
}

test("dashboard counts 429s and 500s, shows chart values and filters History on click", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  // The default limit is 5: eight hits give five 200s and three 429s.
  await hit(target, "/limited", 8);
  await hit(target, "/error", 2);
  await expect(ui.getByTestId("history-row")).toHaveCount(10);

  await ui.getByTestId("tab-dashboard").click();
  await expect(ui.getByTestId("dashboard")).toBeVisible();
  await expect(value(ui, "429")).toHaveText("3");
  await expect(ui.getByTestId("last-429")).toContainText(/last .* \((just now|\d+s ago)\)/);
  await expect(value(ui, "5xx")).toHaveText("2");
  await expect(value(ui, "errors")).toHaveText("5");
  await expect(value(ui, "total")).toHaveText("10");
  await expect(ui.getByTestId("class-count-4xx")).toHaveText("3");
  await expect(ui.getByTestId("class-count-5xx")).toHaveText("2");

  // The chart has a text alternative and a data table that agree with the counters.
  await expect(ui.getByTestId("rate-svg")).toHaveAccessibleName(/Request rate by status class/);
  await ui.getByText("Data table").click();
  const cells = ui.getByTestId("rate-chart").locator("tbody td:nth-child(4)");
  const fours = await cells.allTextContents();
  expect(fours.reduce((a, c) => a + Number(c), 0)).toBe(3);
  await expect(ui.getByTestId("seg-4xx").first()).toBeAttached();

  // Clicking a status code row filters History.
  await ui.getByTestId("bd-code-429").click();
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:429");
  await expect(ui.getByTestId("history-row")).toHaveCount(3);

  // And back: a class legend click and a host row.
  await ui.getByTestId("tab-dashboard").click();
  await ui.getByTestId("legend-5xx").click();
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:5xx");
  await expect(ui.getByTestId("history-row")).toHaveCount(2);

  await ui.getByTestId("tab-dashboard").click();
  await ui
    .getByTestId(/^bd-host-/)
    .first()
    .click();
  await expect(ui.getByTestId("filter-input")).toHaveValue(/^host:/);
  await expect(ui.getByTestId("history-row")).toHaveCount(10);
});

test("Follow filter narrows the dashboard to History's filter and reacts to new traffic", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await hit(target, "/error", 2);
  await hit(target, "/json", 3);
  await expect(ui.getByTestId("history-row")).toHaveCount(5);

  await ui.getByTestId("filter-input").fill("status:5xx");
  await ui.getByTestId("tab-dashboard").click();
  await expect(value(ui, "total")).toHaveText("5");
  await ui.getByTestId("follow-filter").check();
  await expect(value(ui, "total")).toHaveText("2");
  await expect(ui.getByTestId("follow-query")).toHaveText("status:5xx");

  await hit(target, "/error", 1);
  await expect(value(ui, "total")).toHaveText("3");
  await ui.getByTestId("follow-filter").uncheck();
  await expect(value(ui, "total")).toHaveText("6");
});

test("narrow dashboard shows the same counters at 360 px without horizontal scroll", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await hit(target, "/error", 2);
  await expect(ui.getByTestId("history-row")).toHaveCount(2);
  await ui.setViewportSize({ width: 360, height: 700 });
  await expect(ui.getByTestId("layout-narrow")).toBeVisible();
  await ui.getByTestId("tab-dashboard").click();
  await expect(value(ui, "5xx")).toHaveText("2");
  const overflow = await ui
    .getByTestId("dashboard")
    .evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(overflow).toBe(false);
});

test("chart segments filter History by click and by keyboard", async ({
  context,
  server,
  openUi,
}) => {
  const target = await context.newPage();
  await target.goto(`${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);
  await hit(target, "/limited", 7);
  await hit(target, "/error", 2);
  await expect(ui.getByTestId("history-row")).toHaveCount(9);
  await ui.getByTestId("tab-dashboard").click();

  const seg4 = ui.getByTestId("seg-4xx").first();
  await expect(seg4).toHaveAttribute("role", "button");
  await expect(seg4).toHaveAttribute(
    "aria-label",
    /^4xx client error: \d+ requests, filter History$/,
  );
  await seg4.click();
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:4xx");
  await expect(ui.getByTestId("history-row")).toHaveCount(2);

  await ui.getByTestId("tab-dashboard").click();
  const seg5 = ui.getByTestId("seg-5xx").first();
  await seg5.focus();
  await ui.keyboard.press("Enter");
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:5xx");
  await expect(ui.getByTestId("history-row")).toHaveCount(2);

  await ui.getByTestId("tab-dashboard").click();
  await ui.getByTestId("seg-4xx").first().focus();
  await ui.keyboard.press("Space");
  await expect(ui.getByTestId("filter-input")).toHaveValue("status:4xx");
});
