import { describe, expect, it } from "vitest";
import { normalizeStartupToggles } from "./startup";

describe("normalizeStartupToggles", () => {
  it("resets requests:true to false and sets resumeBanner on browser startup", () => {
    expect(normalizeStartupToggles({ requests: true, responses: false }, true)).toEqual({
      requests: false,
      responses: false,
      responseMode: "marked",
      resumeBanner: true,
    });
    expect(normalizeStartupToggles({ requests: true, responses: true }, true)).toEqual({
      requests: false,
      responses: true,
      responseMode: "all",
      resumeBanner: true,
    });
    expect(normalizeStartupToggles({ requests: true }, true)).toEqual({
      requests: false,
      responses: false,
      responseMode: "marked",
      resumeBanner: true,
    });
  });

  it("keeps requests:false without resumeBanner on browser startup", () => {
    expect(normalizeStartupToggles({ requests: false, responses: false }, true)).toEqual({
      requests: false,
      responses: false,
      responseMode: "marked",
      resumeBanner: false,
    });
    expect(
      normalizeStartupToggles({ requests: false, responses: false, responseMode: "off" }, true),
    ).toEqual({
      requests: false,
      responses: false,
      responseMode: "off",
      resumeBanner: false,
    });
  });

  it("preserves requests wish and never shows resumeBanner on service-worker restart", () => {
    expect(normalizeStartupToggles({ requests: true, responses: false }, false)).toEqual({
      requests: true,
      responses: false,
      responseMode: "marked",
      resumeBanner: false,
    });
    expect(normalizeStartupToggles({ requests: false, responses: true }, false)).toEqual({
      requests: false,
      responses: true,
      responseMode: "all",
      resumeBanner: false,
    });
  });

  it("falls back to false with no banner for malformed inputs", () => {
    const fallback = {
      requests: false,
      responses: false,
      responseMode: "marked",
      resumeBanner: false,
    };
    for (const bad of [
      undefined,
      null,
      "true",
      123,
      [],
      {},
      { requests: "true", responses: false },
      { requests: 1, responses: false },
      { requests: true, responses: "no" },
      { requests: true, responses: false, responseMode: "bogus" },
    ]) {
      expect(normalizeStartupToggles(bad, true)).toEqual(fallback);
      expect(normalizeStartupToggles(bad, false)).toEqual(fallback);
    }
  });
});
