import { describe, expect, it } from "vitest";
import { DEFAULT_CREDENTIAL_RULES } from "../credentials";
import { hasSecretWord, isSecretKey } from "./key-match";

describe("isSecretKey", () => {
  it.each([
    "X-CSRFToken",
    "X-AccessToken",
    "X-AuthToken",
    "X-SessionToken",
    "X-Authorization",
    "accessToken",
    "access-token",
    "access.token",
    "refreshToken",
    "new_password",
    "confirm_password",
    "_csrf",
    "csrf_token",
    "authenticity_token",
    "clientSecret",
    "sessionId",
    "private_key",
    "api-key",
    "apiKey",
    "X-API-Key",
    "x_api_key",
    "access_key",
    "secret_key",
    "credentials",
    "Cookie",
    "sig",
    "signature",
    "bearer",
    "sid",
    "otp",
    "pwd",
    "pass",
    "jwt",
    "id_token",
  ])("matches %s", (name) => {
    expect(isSecretKey(name)).toBe(true);
    expect(isSecretKey(name.toUpperCase())).toBe(true);
  });

  it.each([
    "X-API-Keyboard",
    "keyboard",
    "key",
    "passive",
    "compass",
    "author",
    "design",
    "Accept",
    "Content-Type",
    "user",
    "note",
    "WWW-Authenticate",
    "Idempotency-Key",
    "Sec-WebSocket-Key",
    "pwd2",
  ])("does not match the lookalike %s", (name) => {
    expect(isSecretKey(name)).toBe(false);
  });

  it("applies custom rules: extra names match, excluded names do not", () => {
    const rules = {
      ...DEFAULT_CREDENTIAL_RULES,
      extraHeaders: ["x-internal-id"],
      excludedHeaders: ["x-csrf-token"],
      extraParams: ["ticket"],
      excludedParams: ["token"],
    };
    expect(isSecretKey("X-Internal-Id", rules, "header")).toBe(true);
    expect(isSecretKey("X-CSRF-Token", rules, "header")).toBe(false);
    expect(isSecretKey("ticket", rules)).toBe(true);
    expect(isSecretKey("token", rules)).toBe(false);
    expect(isSecretKey("ticket", rules, "header")).toBe(false);
  });
});

describe("hasSecretWord", () => {
  it("finds credential words anywhere in free text", () => {
    expect(hasSecretWord("<password>x</password>")).toBe(true);
    expect(hasSecretWord("accessToken: abc")).toBe(true);
  });
  it("passes harmless text", () => {
    expect(hasSecretWord("hello world, keyboard passive")).toBe(false);
  });
});
