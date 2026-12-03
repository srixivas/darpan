import { attachTo, expect, historyRow, test } from "./fixtures";
import {
  attachAndOpenIntercept,
  openTarget,
  pageResult,
  selectItem,
  setToggle,
  startFetch,
  waitUntilPausing,
} from "./intercept-helpers";

const SAMPLE_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
  "eyJzdWIiOiJ1c2VyXzEyMyIsImlzcyI6ImV4YW1wbGUuY29tIn0." +
  "dGVzdF9zaWduYXR1cmVfMTIzNDU2";

test("History: raw credential highlighting, Request & Response Credentials tab, Reveal/Hide, Copy, Jump to Raw, Find in History", async ({
  context,
  server,
  openUi,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  // 1. Hit /cookie so Chrome receives Set-Cookie (HttpOnly) and stores the cookie.
  await target.evaluate(() => fetch("/cookie"));
  const cookieRow = historyRow(ui, "/cookie");
  await expect(cookieRow).toHaveCount(1);
  await cookieRow.click();

  const cookieResPane = ui.getByTestId("detail-response");
  await cookieResPane.getByTestId("view-credentials").click();
  await expect(cookieResPane.getByTestId("view-credentials")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    cookieResPane.getByTestId("credential-row").filter({ hasText: "session" }),
  ).toContainText("HttpOnly");

  // 2. Hit /echo with Authorization: Bearer <JWT> (and Chrome sends Cookie: session=abc).
  await target.evaluate(
    ([jwt]) =>
      fetch("/echo?api_key=query_secret_987", {
        method: "POST",
        headers: {
          authorization: `Bearer ${jwt}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ password: "demo_password_123" }),
      }),
    [SAMPLE_JWT],
  );

  // 3. Hit /json without that JWT so we can verify Find in History filters it out.
  await target.evaluate(() => fetch("/json?plain=1"));
  await expect(historyRow(ui, "/json?plain=1")).toHaveCount(1);

  const echoRow = historyRow(ui, "/echo?api_key=query_secret_987");
  await expect(echoRow).toHaveCount(1);
  await echoRow.click();

  const reqPane = ui.getByTestId("detail-request");

  // Raw mode shows credential highlighting & gutter marker.
  await reqPane.getByTestId("view-raw").click();
  await expect(reqPane.locator(".cm-credential-secret").first()).toBeVisible();
  await expect(reqPane.locator(".cm-credential-gutter-marker").first()).toBeVisible();

  // Credentials tab lists Cookie, Authorization (unverified JWT), query api_key, JSON password.
  await reqPane.getByTestId("view-credentials").click();
  const authRow = reqPane.getByTestId("credential-row").filter({ hasText: "authorization" });
  await expect(authRow).toHaveCount(1);
  await expect(authRow).toContainText("unverified");
  await expect(authRow).toContainText("user_123");

  // Masked by default, Reveal/Hide toggles full value.
  await expect(authRow.getByTestId("credential-value")).not.toContainText(SAMPLE_JWT);
  await authRow.getByTestId("credential-reveal").click();
  await expect(authRow.getByTestId("credential-value")).toContainText(SAMPLE_JWT);
  await authRow.getByTestId("credential-reveal").click();
  await expect(authRow.getByTestId("credential-value")).not.toContainText(SAMPLE_JWT);

  // Copy copies the full unmasked secret.
  await authRow.getByTestId("credential-copy").click();
  await expect
    .poll(() => ui.evaluate(() => navigator.clipboard.readText()))
    .toBe(`Bearer ${SAMPLE_JWT}`);

  // Jump to Raw switches to raw and selects the span.
  await authRow.getByTestId("credential-jump").click();
  await expect(reqPane.getByTestId("view-raw")).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => ui.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");

  // Find in History filters History to only entries containing the secret and shows chip.
  await reqPane.getByTestId("view-credentials").click();
  await authRow.getByTestId("credential-find-history").click();
  await expect(ui.getByTestId("credential-filter-chip")).toBeVisible();
  await expect(historyRow(ui, "/echo?api_key=query_secret_987")).toHaveCount(1);
  await expect(historyRow(ui, "/json?plain=1")).toHaveCount(0);

  // Clearing the chip restores all entries.
  await ui.getByTestId("credential-filter-clear").click();
  await expect(ui.getByTestId("credential-filter-chip")).toHaveCount(0);
  await expect(historyRow(ui, "/json?plain=1")).toHaveCount(1);
});

test("Intercept & Repeater: Credentials tab and raw credential highlighting", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/page`);
  const ui = await openUi();
  await attachAndOpenIntercept(ui, target);
  await setToggle(ui, "intercept-toggle", true);
  await waitUntilPausing(ui, target);

  await startFetch(target, "cred1", "/echo?token=intercept_tok_42", {
    headers: { "x-api-key": "intercept_key_99", authorization: "Bearer intercept_bearer_77" },
  });
  await selectItem(ui, "/echo?token=intercept_tok_42");

  const detail = ui.getByTestId("intercept-detail");
  await expect(detail.locator(".cm-credential-secret").first()).toBeVisible();
  await detail.getByTestId("view-credentials").click();
  await expect(detail.getByTestId("credential-row").filter({ hasText: "x-api-key" })).toHaveCount(
    1,
  );

  // Send to Repeater before forwarding.
  await ui.getByTestId("send-to-repeater").click();
  await ui.getByTestId("tab-intercept").click();
  await detail.getByTestId("forward-button").click();
  await pageResult(target, "cred1");

  // Verify Repeater request editor highlights credentials and Credentials tab lists them.
  await ui.getByTestId("tab-repeater").click();
  const repReq = ui.getByTestId("repeater-request");
  await expect(repReq.locator(".cm-credential-secret").first()).toBeVisible();
  await repReq.getByTestId("view-credentials").click();
  await expect(repReq.getByTestId("credential-row").filter({ hasText: "x-api-key" })).toHaveCount(
    1,
  );
  await expect(repReq.getByTestId("credential-row").filter({ hasText: "token" })).toHaveCount(1);

  // Send from Repeater and verify RepeaterResponse raw highlighting and Credentials tab.
  await ui.getByTestId("repeater-send").click();
  const repRes = ui.getByTestId("repeater-response");
  await repRes.getByTestId("view-raw").click();
  await expect(repRes.locator(".cm-credential-secret").first()).toBeVisible();
  await repRes.getByTestId("view-credentials").click();
  await expect(repRes.getByTestId("credential-row").filter({ hasText: "x-api-key" })).toHaveCount(
    1,
  );
});

test("Settings: custom header and param credential rules take effect", async ({
  context,
  server,
  openUi,
}) => {
  const target = await openTarget(context, `${server.url}/json`);
  const ui = await openUi();
  await attachTo(ui, target);

  // Add custom and excluded header/param rules in Settings.
  await ui.getByRole("tab", { name: "Settings" }).click();
  await ui.getByTestId("cred-rule-input-extraHeaders").fill("x-custom-badge");
  await ui.getByTestId("cred-rule-add-extraHeaders").click();
  await expect(ui.getByTestId("cred-rule-tag-extraHeaders-x-custom-badge")).toBeVisible();

  await ui.getByTestId("cred-rule-input-extraParams").fill("badge_pin");
  await ui.getByTestId("cred-rule-add-extraParams").click();
  await expect(ui.getByTestId("cred-rule-tag-extraParams-badge_pin")).toBeVisible();

  await ui.getByTestId("cred-rule-input-excludedHeaders").fill("authorization");
  await ui.getByTestId("cred-rule-add-excludedHeaders").click();
  await expect(ui.getByTestId("cred-rule-tag-excludedHeaders-authorization")).toBeVisible();

  await ui.getByTestId("cred-rule-input-excludedParams").fill("token");
  await ui.getByTestId("cred-rule-add-excludedParams").click();
  await expect(ui.getByTestId("cred-rule-tag-excludedParams-token")).toBeVisible();

  // Trigger a request using both custom and excluded headers & params.
  await ui.getByRole("tab", { name: "History" }).click();
  await target.evaluate(() =>
    fetch("/echo?badge_pin=pin_777&token=ignored_tok_1", {
      headers: { "x-custom-badge": "badge_val_888", authorization: "Bearer ignored_auth_1" },
    }),
  );
  const row = historyRow(ui, "/echo?badge_pin=pin_777&token=ignored_tok_1");
  await expect(row).toHaveCount(1);
  await row.click();

  const reqPane = ui.getByTestId("detail-request");
  await reqPane.getByTestId("view-credentials").click();
  await expect(
    reqPane.getByTestId("credential-row").filter({ hasText: "x-custom-badge" }),
  ).toHaveCount(1);
  await expect(reqPane.getByTestId("credential-row").filter({ hasText: "badge_pin" })).toHaveCount(
    1,
  );
  await expect(reqPane.locator(".cred-name").filter({ hasText: /^authorization$/ })).toHaveCount(0);
  await expect(reqPane.locator(".cred-name").filter({ hasText: /^token$/ })).toHaveCount(0);

  // Reset rules to defaults.
  await ui.getByRole("tab", { name: "Settings" }).click();
  await ui.getByTestId("cred-rule-reset").click();
  await expect(ui.getByTestId("cred-rule-tag-extraHeaders-x-custom-badge")).toHaveCount(0);
  await expect(ui.getByTestId("cred-rule-tag-excludedHeaders-authorization")).toHaveCount(0);
  await expect(ui.getByTestId("cred-rule-tag-excludedParams-token")).toHaveCount(0);
});
