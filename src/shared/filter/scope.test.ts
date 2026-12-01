import { describe, expect, it } from "vitest";
import {
  compileScope,
  DEFAULT_SCOPE,
  isPreflight,
  matches,
  NOISE_TYPES,
  patternsFor,
  type Scope,
} from "./scope";

const req = (url: string, method = "GET", resourceType = "XHR") => ({ url, method, resourceType });
const scope = (over: Partial<Scope>): Scope => ({ ...DEFAULT_SCOPE, ...over });

describe("DEFAULT_SCOPE", () => {
  it("matches everything except noise", () => {
    expect(DEFAULT_SCOPE).toEqual({
      include: [],
      exclude: [],
      methods: [],
      resourceTypes: [],
      skipNoise: true,
    });
    expect(matches(DEFAULT_SCOPE, req("https://example.com/a"))).toBe(true);
  });
});

describe("matches", () => {
  it("skips noise types and non-http schemes when skipNoise", () => {
    for (const t of NOISE_TYPES)
      expect(matches(DEFAULT_SCOPE, req("https://e.com/", "GET", t))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("data:text/plain,hi"))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("blob:https://e.com/x"))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("chrome-extension://abc/x.js"))).toBe(false);
  });

  it("keeps noise when skipNoise is off", () => {
    const s = scope({ skipNoise: false });
    expect(matches(s, req("https://e.com/a.png", "GET", "Image"))).toBe(true);
  });

  it("substring rules are case-insensitive", () => {
    const s = scope({ include: [{ pattern: "API", regex: false }] });
    expect(matches(s, req("https://e.com/api/x"))).toBe(true);
    expect(matches(s, req("https://e.com/web"))).toBe(false);
  });

  it("exclude wins over include", () => {
    const s = scope({
      include: [{ pattern: "e.com", regex: false }],
      exclude: [{ pattern: "^https://e\\.com/health", regex: true }],
    });
    expect(matches(s, req("https://e.com/health"))).toBe(false);
    expect(matches(s, req("https://e.com/x"))).toBe(true);
  });

  it("filters by method case-insensitively", () => {
    const s = scope({ methods: ["POST"] });
    expect(matches(s, req("https://e.com/", "post"))).toBe(true);
    expect(matches(s, req("https://e.com/", "GET"))).toBe(false);
  });

  it("explicit resourceTypes override noise defaults", () => {
    const s = scope({ resourceTypes: ["Image"] });
    expect(matches(s, req("https://e.com/", "GET", "Image"))).toBe(true);
    expect(matches(s, req("https://e.com/", "GET", "XHR"))).toBe(false);
  });

  it("an invalid regex never throws and never matches", () => {
    const inc = scope({ include: [{ pattern: "(", regex: true }] });
    expect(matches(inc, req("https://e.com/"))).toBe(false);
    const exc = scope({ exclude: [{ pattern: "(", regex: true }] });
    expect(matches(exc, req("https://e.com/"))).toBe(true);
  });

  it("only tests the first 8 KB of the URL", () => {
    const s = scope({ include: [{ pattern: "TAIL$", regex: true }] });
    expect(matches(s, req(`https://e.com/${"a".repeat(9000)}TAIL`))).toBe(false);
  });

  it("compiles once per scope object (cached by identity)", () => {
    const s = scope({ include: [{ pattern: "a", regex: true }] });
    expect(matches(s, req("https://e.com/a"))).toBe(true);
    s.include[0] = { pattern: "zzz", regex: true };
    expect(matches(s, req("https://e.com/a"))).toBe(true);
    expect(matches({ ...s }, req("https://e.com/a"))).toBe(false);
  });
});

describe("compileScope", () => {
  it("accepts valid scopes", () => {
    expect(compileScope(scope({ include: [{ pattern: "a+", regex: true }] }))).toEqual({
      ok: true,
    });
  });
  it("reports invalid regex readably", () => {
    const r = compileScope(scope({ exclude: [{ pattern: "(", regex: true }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("(");
  });
});

describe("patternsFor", () => {
  it("emits one pattern per allowed type, excluding noise and Preflight", () => {
    const p = patternsFor(DEFAULT_SCOPE, "Request");
    const types = p.map((x) => x.resourceType);
    expect(types).toContain("XHR");
    expect(types).toContain("Document");
    for (const t of [...NOISE_TYPES, "Preflight"]) expect(types).not.toContain(t);
    expect(p.every((x) => x.urlPattern === "*" && x.requestStage === "Request")).toBe(true);
  });

  it("emits listed types when resourceTypes is set", () => {
    const p = patternsFor(scope({ resourceTypes: ["Fetch", "XHR"] }), "Response");
    expect(p).toEqual([
      { urlPattern: "*", resourceType: "Fetch", requestStage: "Response" },
      { urlPattern: "*", resourceType: "XHR", requestStage: "Response" },
    ]);
  });

  it("emits a single wildcard when noise is not skipped and no types listed", () => {
    expect(patternsFor(scope({ skipNoise: false }), "Request")).toEqual([
      { urlPattern: "*", requestStage: "Request" },
    ]);
  });

  it("is deterministic", () => {
    expect(patternsFor(DEFAULT_SCOPE, "Request")).toEqual(
      patternsFor({ ...DEFAULT_SCOPE }, "Request"),
    );
  });
});

describe("isPreflight", () => {
  it("needs OPTIONS and access-control-request-method", () => {
    expect(
      isPreflight({ method: "OPTIONS", headers: { "Access-Control-Request-Method": "PUT" } }),
    ).toBe(true);
    expect(isPreflight({ method: "OPTIONS", headers: {} })).toBe(false);
    expect(
      isPreflight({ method: "GET", headers: { "access-control-request-method": "PUT" } }),
    ).toBe(false);
  });
});
