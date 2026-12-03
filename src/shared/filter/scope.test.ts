import { describe, expect, it } from "vitest";
import { expectNearLinear } from "../../../test/support/scaling";
import {
  compileScope,
  DEFAULT_SCOPE,
  isPreflight,
  matches,
  NOISE_TYPES,
  patternsFor,
  seedScopeForOrigin,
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
      expect(matches(DEFAULT_SCOPE, req("https://example.com/", "GET", t))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("data:text/plain,hi"))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("blob:https://example.com/x"))).toBe(false);
    expect(matches(DEFAULT_SCOPE, req("chrome-extension://abc/x.js"))).toBe(false);
  });

  it("keeps noise when skipNoise is off", () => {
    const s = scope({ skipNoise: false });
    expect(matches(s, req("https://example.com/a.png", "GET", "Image"))).toBe(true);
  });

  it("substring rules are case-insensitive", () => {
    const s = scope({ include: [{ pattern: "API", regex: false }] });
    expect(matches(s, req("https://example.com/api/x"))).toBe(true);
    expect(matches(s, req("https://example.com/web"))).toBe(false);
  });

  it("exclude wins over include", () => {
    const s = scope({
      include: [{ pattern: "example.com", regex: false }],
      exclude: [{ pattern: "^https://example\\.com/health", regex: true }],
    });
    expect(matches(s, req("https://example.com/health"))).toBe(false);
    expect(matches(s, req("https://example.com/x"))).toBe(true);
  });

  it("filters by method case-insensitively", () => {
    const s = scope({ methods: ["POST"] });
    expect(matches(s, req("https://example.com/", "post"))).toBe(true);
    expect(matches(s, req("https://example.com/", "GET"))).toBe(false);
  });

  it("explicit resourceTypes override noise defaults", () => {
    const s = scope({ resourceTypes: ["Image"] });
    expect(matches(s, req("https://example.com/", "GET", "Image"))).toBe(true);
    expect(matches(s, req("https://example.com/", "GET", "XHR"))).toBe(false);
  });

  it("an invalid regex never throws and never matches", () => {
    const inc = scope({ include: [{ pattern: "(", regex: true }] });
    expect(matches(inc, req("https://example.com/"))).toBe(false);
    const exc = scope({ exclude: [{ pattern: "(", regex: true }] });
    expect(matches(exc, req("https://example.com/"))).toBe(true);
  });

  it("only tests the first 2 KB of the URL", () => {
    const s = scope({ include: [{ pattern: "TAIL$", regex: true }] });
    expect(matches(s, req(`https://example.com/${"a".repeat(3000)}TAIL`))).toBe(false);
  });

  it("compiles once per scope object (cached by identity)", () => {
    const s = scope({ include: [{ pattern: "a", regex: true }] });
    expect(matches(s, req("https://example.com/a"))).toBe(true);
    s.include[0] = { pattern: "zzz", regex: true };
    expect(matches(s, req("https://example.com/a"))).toBe(true);
    expect(matches({ ...s }, req("https://example.com/a"))).toBe(false);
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

describe("nested quantifiers", () => {
  it("compileScope rejects them", () => {
    const r = compileScope(scope({ include: [{ pattern: "(a+)+$", regex: true }] }));
    expect(r).toEqual({ ok: false, error: expect.stringContaining("nested quantifier") });
  });
  it("matches never runs them", () => {
    const s = scope({ include: [{ pattern: "(a+)+$", regex: true }] });
    expect(matches(s, req(`https://example.com/${"a".repeat(40)}!`))).toBe(false);
  });
  it.each(["^(a|aa)+$", "(a|a?)+", "((a+))+", "(.*a){10}"])(
    "rejects %s and never runs it",
    (pattern) => {
      const r = compileScope(scope({ include: [{ pattern, regex: true }] }));
      expect(r).toEqual({ ok: false, error: expect.stringContaining("may be too slow") });
      const s = scope({ exclude: [{ pattern, regex: true }] });
      // An exclude that never runs excludes nothing, and never backtracks.
      expectNearLinear((n) => {
        expect(matches(s, req(`https://example.com/${"a".repeat(n)}!`))).toBe(true);
      }, 500);
    },
  );
  it("rejects a regex over the length cap with a short message", () => {
    const pattern = `^${"a".repeat(600)}`;
    const r = compileScope(scope({ include: [{ pattern, regex: true }] }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("longer than 512 characters");
      expect(r.error.length).toBeLessThan(200);
    }
  });
  it("still accepts a long substring rule (not a regex)", () => {
    const pattern = "a".repeat(600);
    expect(compileScope(scope({ include: [{ pattern, regex: false }] }))).toEqual({ ok: true });
  });
  it("still accepts ordinary regexes", () => {
    const rules = ["\\.(js|css)$", "^https://[^/]*example\\.com/", "/v[0-9]+/"];
    const s = scope({ include: rules.map((pattern) => ({ pattern, regex: true })) });
    expect(compileScope(s)).toEqual({ ok: true });
    expect(matches(s, req("https://example.com/v2/x"))).toBe(true);
  });
});

describe("patternsFor", () => {
  it("emits a single wildcard by default", () => {
    expect(patternsFor(DEFAULT_SCOPE, "Request")).toEqual([
      { urlPattern: "*", requestStage: "Request" },
    ]);
  });

  it("emits listed types when resourceTypes is set", () => {
    const p = patternsFor(scope({ resourceTypes: ["Fetch", "XHR"] }), "Response");
    expect(p).toEqual([
      { urlPattern: "*", resourceType: "Fetch", requestStage: "Response" },
      { urlPattern: "*", resourceType: "XHR", requestStage: "Response" },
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

describe("seedScopeForOrigin", () => {
  const mustSeed = (url: string): Scope => {
    const s = seedScopeForOrigin(url);
    if (!s) throw new Error(`expected scope for ${url}`);
    return s;
  };

  it("seeds a regex include for example.com and blocks evil-example.com and subdomains", () => {
    const s = mustSeed("https://example.com/app/login");
    expect(s).toEqual({
      ...DEFAULT_SCOPE,
      include: [{ pattern: "^https?://example\\.com/", regex: true }],
    });
    expect(compileScope(s)).toEqual({ ok: true });
    expect(matches(s, req("https://example.com/x"))).toBe(true);
    expect(matches(s, req("http://example.com/x"))).toBe(true);
    expect(matches(s, req("https://evil-example.com/"))).toBe(false);
    expect(matches(s, req("https://sub.example.com/"))).toBe(false);
    expect(matches(s, req("https://exampleXcom/"))).toBe(false);
  });

  it("preserves port for localhost:8080", () => {
    const s = mustSeed("http://localhost:8080/api");
    expect(s.include).toEqual([{ pattern: "^https?://localhost:8080/", regex: true }]);
    expect(matches(s, req("http://localhost:8080/x"))).toBe(true);
    expect(matches(s, req("http://localhost:80800/x"))).toBe(false);
    expect(matches(s, req("http://127.0.0.1:8080/x"))).toBe(false);
  });

  it("escapes IPv4 and IPv6 hosts", () => {
    const v4 = mustSeed("http://127.0.0.1:3000/page");
    expect(v4.include).toEqual([{ pattern: "^https?://127\\.0\\.0\\.1:3000/", regex: true }]);
    expect(matches(v4, req("http://127.0.0.1:3000/x"))).toBe(true);
    expect(matches(v4, req("http://127x0x0x1:3000/x"))).toBe(false);

    const v6 = mustSeed("http://[::1]:8080/");
    expect(v6.include).toEqual([{ pattern: "^https?://\\[::1\\]:8080/", regex: true }]);
    expect(compileScope(v6)).toEqual({ ok: true });
    expect(matches(v6, req("http://[::1]:8080/x"))).toBe(true);
  });

  it("returns undefined for non-http(s) and invalid URLs", () => {
    expect(seedScopeForOrigin("chrome://settings")).toBeUndefined();
    expect(seedScopeForOrigin("about:blank")).toBeUndefined();
    expect(seedScopeForOrigin("data:text/html,hi")).toBeUndefined();
    expect(seedScopeForOrigin("file:///tmp/x")).toBeUndefined();
    expect(seedScopeForOrigin("not-a-url")).toBeUndefined();
    expect(seedScopeForOrigin("")).toBeUndefined();
  });
});
