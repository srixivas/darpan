import { describe, expect, it } from "vitest";
import { regexRisk } from "../filter/regex-safety";
import {
  redactParamPairs,
  redactPathSegments,
  redactText,
  redactTokens,
  TOKEN_SOURCES,
} from "./value-patterns";

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";

describe("token patterns are linear", () => {
  it.each(Object.entries(TOKEN_SOURCES))("%s passes the regex-safety check", (_n, src) => {
    expect(regexRisk(src)).toBeNull();
  });

  it("handles a 1 MB run quickly", () => {
    const start = Date.now();
    redactText("a1".repeat(500_000));
    redactText(`x ${"A".repeat(1_000_000)} Bearer`);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

describe("redactTokens", () => {
  it("masks JWTs under any key", () => {
    expect(redactTokens(`{"data":"${JWT}"}`)).toBe('{"data":"<redacted>"}');
  });

  it("masks Bearer and Basic credentials but keeps the scheme", () => {
    expect(redactTokens("see Bearer abcdefgh12345 and basic dXNlcjpwYXNz")).toBe(
      "see Bearer <redacted> and basic <redacted>",
    );
  });

  it.each([
    "ghp_" + "a1B2".repeat(6),
    "gho_" + "a1B2".repeat(6),
    "sk-" + "Ab12".repeat(5),
    "xoxb-1234567890-abcdef",
    "AKIAABCDEFGHIJKLMNOP",
    "AIza" + "Ab1_".repeat(8),
    "sk_live_" + "Ab12".repeat(5),
  ])("masks the known prefix %s", (tok) => {
    expect(redactTokens(`value=${tok}!`)).toBe("value=<redacted>!");
  });

  it("masks long opaque tokens that mix letters and digits", () => {
    expect(redactTokens("id a8Fk29xQp0Lm3Zr7Vb1Nc5Td")).toBe("id <redacted>");
    expect(redactTokens("0123456789abcdef0123456789abcdef")).toBe("<redacted>");
  });

  it("keeps UUIDs, normal words and short ids", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(redactTokens(`/items/${uuid}/x`)).toBe(`/items/${uuid}/x`);
    expect(redactTokens("internationalizationandlocalization")).toBe(
      "internationalizationandlocalization",
    );
    expect(redactTokens("order 12345 of user bob, sku AB12")).toBe(
      "order 12345 of user bob, sku AB12",
    );
    expect(redactTokens("Bearer is a word")).toBe("Bearer is a word");
  });
});

describe("path segments and parameters", () => {
  it("masks token-looking path segments, keeps names, uuids and numbers", () => {
    expect(redactPathSegments("https://example.com/reset/a8Fk29xQp0Lm/ok")).toBe(
      "https://example.com/reset/<redacted>/ok",
    );
    expect(redactPathSegments("/invite/" + JWT.replaceAll(".", "") + "?x=1")).toContain(
      "<redacted>",
    );
    const keep = "https://example.com/users/123e4567-e89b-12d3-a456-426614174000/profile/v2";
    expect(redactPathSegments(keep)).toBe(keep);
    expect(redactPathSegments("https://example.com/api/v1/products?id=7")).toBe(
      "https://example.com/api/v1/products?id=7",
    );
  });

  it("masks credential params in free text and relative URLs", () => {
    expect(redactParamPairs("/cb?code=1&token=abc123&q=x#access_token=zzz")).toBe(
      "/cb?code=1&token=<redacted>&q=x#access_token=<redacted>",
    );
  });
});

describe("redactText", () => {
  it.each([
    ["Location", "https://example.com/cb?code=1&token=secretvalue1"],
    ["Referer", "https://example.com/p?access_token=secretvalue1"],
    ["Link", '<https://example.com/n?api_key=secretvalue1>; rel="next"'],
    ["Content-Location", "/doc?session=secretvalue1"],
    ["Refresh", "0; url=https://example.com/x?token=secretvalue1"],
  ])("%s keeps no credential param value", (_h, v) => {
    expect(redactText(v)).not.toContain("secretvalue1");
  });

  it("masks userinfo inside text and URL-valued JSON strings", () => {
    expect(redactText('{"url":"https://bob:pw9@example.com/a?token=zz11"}')).toBe(
      '{"url":"https://<redacted>@example.com/a?token=<redacted>"}',
    );
  });

  it("leaves ordinary text and URLs alone", () => {
    const t = 'Visit https://example.com/docs/getting-started?lang=en for "details".';
    expect(redactText(t)).toBe(t);
  });
});
