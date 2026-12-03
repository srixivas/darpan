import type { Page } from "@playwright/test";
import { attachTo, expect, historyRow, test } from "./fixtures";
import { openTarget } from "./intercept-helpers";

async function sendSecretRequest(target: Page): Promise<void> {
  await target.evaluate(async () => {
    document.cookie = "sid=cookieval123; path=/";
    await fetch("/echo?access_token=qtok999&q=1", {
      headers: { Authorization: "Bearer abc", "X-API-Key": "keyval777" },
    });
  });
}

const ROW = "/echo?access_token=qtok999&q=1";

test("copy as curl redacts secrets by default and only includes them on opt-in", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  await sendSecretRequest(target);
  await expect(historyRow(ui, ROW)).toHaveCount(1);
  await historyRow(ui, ROW).click();

  const read = async (): Promise<string> => {
    await ui.bringToFront();
    return ui.evaluate(() => navigator.clipboard.readText());
  };

  // Default: nothing secret reaches the clipboard, structure stays.
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  const safe = await read();
  for (const secret of ["abc", "cookieval123", "keyval777", "qtok999"]) {
    expect(safe).not.toContain(secret);
  }
  expect(safe).toContain("<redacted>");
  expect(safe).toContain("sid=<redacted>");
  expect(safe).toContain("Authorization: Bearer <redacted>");
  expect(safe).toContain("q=1");

  // Opt-in includes them and says so.
  await ui.getByTestId("curl-secrets").check();
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied with secrets");
  const full = await read();
  for (const secret of ["Bearer abc", "sid=cookieval123", "keyval777", "qtok999"]) {
    expect(full).toContain(secret);
  }
  // The opt-in is for one copy only.
  await expect(ui.getByTestId("curl-secrets")).not.toBeChecked();

  // Tick again, reload: the choice is not remembered.
  await ui.getByTestId("curl-secrets").check();
  await ui.reload();
  await ui.getByTestId("tab-history").click();
  await sendSecretRequest(target);
  await historyRow(ui, ROW).first().click();
  await expect(ui.getByTestId("curl-secrets")).not.toBeChecked();
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  const again = await read();
  expect(again).not.toContain("cookieval123");
  expect(again).toContain("<redacted>");
});

test("copy as curl redacts text/plain JSON bodies, camelCase keys, token headers and userinfo", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachTo(ui, target);

  await target.evaluate(async () => {
    await fetch("/echo?body=json", {
      method: "POST",
      headers: { "X-CSRFToken": "csrfval555" },
      body: '{"user":"bob","accessToken":"jsontok888","big":12345678901234567890}',
    });
    const { protocol, host } = window.location;
    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", `${protocol}//ruser:rpass999@${host}/echo?body=userinfo`);
      xhr.onloadend = () => resolve();
      xhr.send();
    });
  });

  const read = async (): Promise<string> => {
    await ui.bringToFront();
    return ui.evaluate(() => navigator.clipboard.readText());
  };

  await historyRow(ui, "/echo?body=json").click();
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  const safe = await read();
  expect(safe).not.toContain("jsontok888");
  expect(safe).not.toContain("csrfval555");
  expect(safe).toContain('"accessToken":"<redacted>"');
  expect(safe).toContain("12345678901234567890");
  expect(safe).toContain("X-CSRFToken: <redacted>");

  await ui.getByTestId("curl-secrets").check();
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied with secrets");
  const full = await read();
  expect(full).toContain("jsontok888");
  expect(full).toContain("csrfval555");

  await historyRow(ui, "/echo?body=userinfo").click();
  await ui.getByTestId("copy-curl-button").click();
  await expect(ui.getByTestId("copy-curl-status")).toHaveText("Copied");
  const info = await read();
  expect(info).not.toContain("rpass999");
  expect(info).toContain("<redacted>@");
});
