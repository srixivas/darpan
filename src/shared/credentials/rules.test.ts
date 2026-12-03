import { describe, expect, it } from "vitest";
import {
  classifyHeaderCredential,
  classifyParamCredential,
  DEFAULT_CREDENTIAL_RULES,
  isHeaderExcluded,
  isParamExcluded,
  normalizeCredentialRules,
} from "./rules";

describe("normalizeCredentialRules", () => {
  it("returns empty defaults for invalid inputs", () => {
    expect(normalizeCredentialRules(null)).toEqual(DEFAULT_CREDENTIAL_RULES);
    expect(normalizeCredentialRules("bad")).toEqual(DEFAULT_CREDENTIAL_RULES);
    expect(normalizeCredentialRules([])).toEqual(DEFAULT_CREDENTIAL_RULES);
  });

  it("normalizes, trims, lowercases, and deduplicates rule lists", () => {
    expect(
      normalizeCredentialRules({
        extraHeaders: [" X-Custom-Auth ", "x-custom-auth", "", 42],
        excludedHeaders: ["Cookie"],
        extraParams: [" pin ", "PIN"],
        excludedParams: ["Auth"],
      }),
    ).toEqual({
      extraHeaders: ["x-custom-auth"],
      excludedHeaders: ["cookie"],
      extraParams: ["pin"],
      excludedParams: ["auth"],
    });
  });
  it("caps each rule list at MAX_RULE_ENTRIES (500)", () => {
    const many = Array.from({ length: 600 }, (_, i) => `x-hdr-${i}`);
    const normalized = normalizeCredentialRules({ extraHeaders: many });
    expect(normalized.extraHeaders).toHaveLength(500);
    expect(normalized.extraHeaders[0]).toBe("x-hdr-0");
    expect(normalized.extraHeaders[499]).toBe("x-hdr-499");
  });
});

describe("classifyHeaderCredential", () => {
  it("matches default exact and substring header names", () => {
    expect(classifyHeaderCredential("authorization", DEFAULT_CREDENTIAL_RULES)).toBe("bearer");
    expect(classifyHeaderCredential("x-api-key", DEFAULT_CREDENTIAL_RULES)).toBe("api-key");
    expect(classifyHeaderCredential("x-csrf-token", DEFAULT_CREDENTIAL_RULES)).toBe("csrf");
    expect(classifyHeaderCredential("x-custom-secret-id", DEFAULT_CREDENTIAL_RULES)).toBe("secret");
    expect(classifyHeaderCredential("content-type", DEFAULT_CREDENTIAL_RULES)).toBeNull();
  });

  it("does not match Object.prototype properties", () => {
    expect(classifyHeaderCredential("constructor", DEFAULT_CREDENTIAL_RULES)).toBeNull();
    expect(classifyHeaderCredential("__proto__", DEFAULT_CREDENTIAL_RULES)).toBeNull();
    expect(classifyHeaderCredential("toString", DEFAULT_CREDENTIAL_RULES)).toBeNull();
  });

  it("exempts non-credential standard headers unless explicitly in extraHeaders", () => {
    const standard = [
      "www-authenticate",
      "proxy-authenticate",
      "sec-websocket-key",
      "idempotency-key",
      "public-key-pins",
      "public-key-pins-report-only",
    ];
    for (const h of standard) {
      expect(classifyHeaderCredential(h, DEFAULT_CREDENTIAL_RULES)).toBeNull();
    }

    const withExtra = normalizeCredentialRules({ extraHeaders: ["Idempotency-Key"] });
    expect(classifyHeaderCredential("idempotency-key", withExtra)).toBe("token");
  });

  it("honors excludedHeaders and extraHeaders case-insensitively", () => {
    const rules = normalizeCredentialRules({
      extraHeaders: ["X-Device-Id"],
      excludedHeaders: ["X-Api-Key"],
    });
    expect(isHeaderExcluded("x-api-key", rules)).toBe(true);
    expect(isHeaderExcluded("x-device-id", rules)).toBe(false);
    expect(classifyHeaderCredential("x-api-key", rules)).toBeNull();
    expect(classifyHeaderCredential("X-DEVICE-ID", rules)).toBe("token");
  });
});

describe("classifyParamCredential", () => {
  it("matches default exact and substring param names", () => {
    expect(classifyParamCredential("access_token", DEFAULT_CREDENTIAL_RULES)).toBe("token");
    expect(classifyParamCredential("password", DEFAULT_CREDENTIAL_RULES)).toBe("password");
    expect(classifyParamCredential("user_passwd", DEFAULT_CREDENTIAL_RULES)).toBe("password");
    expect(classifyParamCredential("user_passphrase", DEFAULT_CREDENTIAL_RULES)).toBe("password");
    expect(classifyParamCredential("x-api-key", DEFAULT_CREDENTIAL_RULES)).toBe("api-key");
    expect(classifyParamCredential("aws_access_key", DEFAULT_CREDENTIAL_RULES)).toBe("api-key");
    expect(classifyParamCredential("user_session_id", DEFAULT_CREDENTIAL_RULES)).toBe("session");
    expect(classifyParamCredential("auth_jwt", DEFAULT_CREDENTIAL_RULES)).toBe("jwt");
    expect(classifyParamCredential("csrf_token", DEFAULT_CREDENTIAL_RULES)).toBe("csrf");
    expect(classifyParamCredential("page", DEFAULT_CREDENTIAL_RULES)).toBeNull();
  });

  it("does not match Object.prototype properties", () => {
    expect(classifyParamCredential("constructor", DEFAULT_CREDENTIAL_RULES)).toBeNull();
    expect(classifyParamCredential("__proto__", DEFAULT_CREDENTIAL_RULES)).toBeNull();
    expect(classifyParamCredential("toString", DEFAULT_CREDENTIAL_RULES)).toBeNull();
  });

  it("honors excludedParams and extraParams", () => {
    const rules = normalizeCredentialRules({
      extraParams: ["pin_code"],
      excludedParams: ["sid"],
    });
    expect(isParamExcluded("sid", rules)).toBe(true);
    expect(isParamExcluded("pin_code", rules)).toBe(false);
    expect(classifyParamCredential("sid", rules)).toBeNull();
    expect(classifyParamCredential("pin_code", rules)).toBe("token");
  });
});
