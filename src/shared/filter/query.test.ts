import { describe, expect, it } from "vitest";
import { expectNearLinear } from "../../../test/support/scaling";
import { MAX_QUERY_CHARS, compile, globMatch, regexSources, type FilterEntry } from "./query";

type Over = { [K in keyof Omit<FilterEntry, "flags">]?: FilterEntry[K] | undefined } & {
  flags?: Partial<FilterEntry["flags"]>;
};

function entry(over: Over = {}): FilterEntry {
  const { flags, ...rest } = over;
  return {
    method: "GET",
    resourceType: "XHR",
    url: "https://api.example.com/v1/users?id=1",
    status: 200,
    mimeType: "application/json",
    state: "complete",
    ...rest,
    flags: {
      preflight: false,
      fromCache: false,
      redirected: false,
      requestBodyIncomplete: false,
      ...flags,
    },
  } as FilterEntry;
}

function run(query: string, e: FilterEntry, inScope?: (e: FilterEntry) => boolean): boolean {
  const r = compile(query, inScope ? { inScope } : {});
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.matches(e);
}

function errors(query: string) {
  const r = compile(query);
  if (r.ok) throw new Error("expected errors");
  return r.errors;
}

describe("terms", () => {
  it("empty and blank queries match everything", () => {
    expect(run("", entry())).toBe(true);
    expect(run("   \t ", entry())).toBe(true);
  });

  it("free text is a case-insensitive URL substring", () => {
    expect(run("USERS", entry())).toBe(true);
    expect(run("orders", entry())).toBe(false);
    expect(run("https://api.example.com", entry())).toBe(true);
    expect(run("/v1/users", entry())).toBe(true);
  });

  it("host matches wildcards against the whole hostname, ignoring port", () => {
    const e = entry({ url: "http://app.example.com:8080/x" });
    expect(run("host:*.example.com", e)).toBe(true);
    expect(run("host:app.example.com", e)).toBe(true);
    expect(run("host:app.example.com:8080", e)).toBe(true);
    expect(run("host:example.com", e)).toBe(false);
    expect(run("host:app.*", e)).toBe(true);
    expect(run("HOST:APP.EXAMPLE.COM", e)).toBe(true);
  });

  it("host ignores userinfo", () => {
    expect(run("host:evil.test", entry({ url: "https://evil.test@api.example.com/" }))).toBe(false);
  });

  it("domain matches the domain and its subdomains only", () => {
    expect(run("domain:example.com", entry())).toBe(true);
    expect(run("domain:.example.com", entry())).toBe(true);
    expect(run("domain:ample.com", entry())).toBe(false);
    expect(run("domain:example.com", entry({ url: "https://example.com/" }))).toBe(true);
  });

  it("method accepts a comma list, any case", () => {
    expect(run("method:post,get", entry())).toBe(true);
    expect(run("method:POST", entry())).toBe(false);
  });

  it("status takes codes, classes, ranges and lists", () => {
    expect(run("status:200", entry())).toBe(true);
    expect(run("status:2xx", entry())).toBe(true);
    expect(run("status:4XX", entry())).toBe(false);
    expect(run("status:200-299", entry({ status: 204 }))).toBe(true);
    expect(run("status:300-399", entry({ status: 204 }))).toBe(false);
    expect(run("status:404,5xx", entry({ status: 503 }))).toBe(true);
    expect(run("status:2xx", entry({ status: undefined }))).toBe(false);
  });

  it("mime is a substring of the response type", () => {
    expect(run("mime:json", entry())).toBe(true);
    expect(run("mime:html", entry())).toBe(false);
    expect(run("mime:json", entry({ mimeType: undefined }))).toBe(false);
  });

  it("path matches the path only, with optional wildcards", () => {
    expect(run("path:/v1", entry())).toBe(true);
    expect(run("path:users", entry())).toBe(true);
    expect(run("path:/v*/users", entry())).toBe(true);
    expect(run("path:api.example", entry())).toBe(false);
    expect(run("path:id=1", entry())).toBe(false);
  });

  it("has:body and has:cookie read the summary booleans", () => {
    expect(run("has:body", entry({ hasBody: true }))).toBe(true);
    expect(run("has:body", entry())).toBe(false);
    expect(run("-has:body", entry({ hasBody: false }))).toBe(true);
    expect(run("has:cookie", entry({ hasCookie: true }))).toBe(true);
    expect(run("has:cookie", entry())).toBe(false);
  });

  it("auth: matches the classified state, with aliases", () => {
    const authn = entry({ auth: { state: "authn", signals: [] } });
    const plain = entry({ auth: { state: "unauthn", signals: [] } });
    for (const q of ["auth:yes", "auth:authn", "AUTH:Yes"]) {
      expect(run(q, authn)).toBe(true);
      expect(run(q, plain)).toBe(false);
    }
    for (const q of ["auth:no", "auth:unauthn", "-auth:yes"]) {
      expect(run(q, plain)).toBe(true);
      expect(run(q, authn)).toBe(false);
    }
    expect(run("auth:no", entry())).toBe(true);
    expect(run("auth:no status:2xx", entry({ status: 200 }))).toBe(true);
    expect(errors("auth:maybe")[0]?.message).toMatch(/Unknown "auth:"/);
  });

  it("has:params looks for a non-empty query string", () => {
    expect(run("has:params", entry())).toBe(true);
    expect(run("has:params", entry({ url: "https://a.test/x" }))).toBe(false);
    expect(run("has:params", entry({ url: "https://a.test/x?" }))).toBe(false);
    expect(run("has:params", entry({ url: "https://a.test/x#a?b" }))).toBe(false);
  });

  it("is: reads the row flags and state", () => {
    expect(run("is:edited", entry({ flags: { responseEdited: true } }))).toBe(true);
    expect(run("is:edited", entry())).toBe(false);
    expect(run("is:intercepted", entry({ flags: { intercepted: true } }))).toBe(true);
    expect(run("is:failed", entry({ state: "failed" }))).toBe(true);
    expect(run("is:preflight", entry({ flags: { preflight: true } }))).toBe(true);
  });

  it("in:scope defers to the supplied predicate", () => {
    expect(run("in:scope", entry(), () => true)).toBe(true);
    expect(run("in:scope", entry(), () => false)).toBe(false);
    expect(run("-in:scope", entry(), () => false)).toBe(true);
  });

  it("regex terms are case-insensitive and tested against the URL", () => {
    expect(run("re:users\\?id=\\d+", entry())).toBe(true);
    expect(run("re:^https:\\/\\/API", entry())).toBe(true);
    expect(run("re:orders", entry())).toBe(false);
  });

  it("a slash-wrapped word is plain text, not a regex", () => {
    expect(run("/api/", entry({ url: "https://api.example.com/v1" }))).toBe(false);
    expect(run("/api/", entry({ url: "https://example.com/api/x" }))).toBe(true);
    expect(run("re:api", entry({ url: "https://api.example.com/v1" }))).toBe(true);
    expect(run('re:"v1/users"', entry())).toBe(true);
    expect(run("-re:orders", entry())).toBe(true);
  });

  it("a word that only starts with a slash is free text", () => {
    expect(run("/v1/users", entry())).toBe(true);
    expect(run("/v1/orders", entry())).toBe(false);
  });
});

describe("combination", () => {
  it("juxtaposition is AND", () => {
    expect(run("method:get status:200 users", entry())).toBe(true);
    expect(run("method:get status:404", entry())).toBe(false);
  });

  it("OR binds looser than AND", () => {
    const e = entry({ method: "POST", status: 500 });
    expect(run("method:get status:500 OR method:post status:500", e)).toBe(true);
    expect(run("method:get status:500 OR method:put status:500", e)).toBe(false);
    expect(run("method:get OR method:post OR method:put", e)).toBe(true);
  });

  it("OR is only an operator when bare and upper-case", () => {
    expect(run('"OR"', entry({ url: "https://a.test/?q=OR" }))).toBe(true);
    expect(run("or", entry({ url: "https://a.test/color" }))).toBe(true);
    expect(run("-OR", entry({ url: "https://a.test/" }))).toBe(true);
  });

  it("- negates any term", () => {
    expect(run("-status:304", entry())).toBe(true);
    expect(run("-status:200", entry())).toBe(false);
    expect(run("-users", entry())).toBe(false);
    expect(run("-re:users", entry())).toBe(false);
    expect(run("-has:params", entry())).toBe(false);
    expect(run('-"v1/users"', entry())).toBe(false);
    expect(run("-method:post -status:304", entry())).toBe(true);
  });

  it("a lone or embedded dash is literal text", () => {
    expect(run("-", entry({ url: "https://a.test/a-b" }))).toBe(true);
    expect(run("a-b", entry({ url: "https://a.test/a-b" }))).toBe(true);
    expect(run("--", entry({ url: "https://a.test/a-b" }))).toBe(false);
  });
});

describe("quoting", () => {
  it("quotes keep spaces and escapes", () => {
    const e = entry({ url: 'https://a.test/a%20b?q=x y&n="1"' });
    expect(run('"x y"', e)).toBe(true);
    expect(run('"n=\\"1\\""', e)).toBe(true);
    expect(run('"a\\\\b"', entry({ url: "https://a.test/a\\b" }))).toBe(true);
  });

  it("quotes work after a key", () => {
    expect(run('path:"/v1/users" -method:"POST"', entry())).toBe(true);
    expect(run('mime:"application/json"', entry())).toBe(true);
  });

  it("an unknown key leaves the word as free text", () => {
    expect(run("https://api.example.com/v1", entry())).toBe(true);
    expect(run("unknown:thing", entry({ url: "https://a.test/unknown:thing" }))).toBe(true);
  });
});

describe("errors", () => {
  it("reports unterminated quotes at the opening quote", () => {
    const [e] = errors('method:get "abc');
    expect(e).toMatchObject({ message: "Unterminated quote", start: 11, end: 15 });
  });

  it("reports an unterminated quote after a key", () => {
    expect(errors('path:"abc')[0]).toMatchObject({ start: 5 });
  });

  it("rejects text glued to a closing quote", () => {
    expect(errors('"a"b')[0]?.message).toMatch(/space after the closing quote/);
  });

  it("flags missing and unknown values with the term's span", () => {
    expect(errors("a method: b")[0]).toMatchObject({ start: 2, end: 9 });
    expect(errors("status:abc")[0]?.message).toMatch(/Bad status/);
    expect(errors("status:5xx,9")[0]?.message).toMatch(/Bad status/);
    expect(errors("status:300-200")[0]?.message).toMatch(/backwards/);
    expect(errors("is:slow")[0]?.message).toMatch(/Unknown "is:"/);
    expect(errors("in:world")[0]?.message).toMatch(/Unknown "in:"/);
    expect(errors("has:nope")[0]?.message).toMatch(/Unknown "has:"/);
  });

  it("in:scope is an error without a scope predicate", () => {
    expect(errors("in:scope")[0]?.message).toMatch(/not available/);
  });

  it("flags misplaced OR", () => {
    expect(errors("OR a")[0]).toMatchObject({ start: 0, end: 2 });
    expect(errors("a OR")[0]).toMatchObject({ start: 2, end: 4 });
    expect(errors("a OR OR b")[0]).toMatchObject({ start: 5, end: 7 });
  });

  it("reports every bad term, up to a cap", () => {
    expect(errors("is:x status:y method:").map((e) => e.start)).toEqual([0, 5, 14]);
    const many = errors(Array(50).fill("is:x").join(" "));
    expect(many.length).toBeLessThanOrEqual(8);
  });

  it("rejects adjacent quantifiers that backtrack polynomially, and finishes fast on a long URL", () => {
    const risky = "re:^a*a*a*a*a*b$";
    expect(errors(risky)[0]?.message).toMatch(/too slow/);
    expect(errors("re:a+.*b+.*c+.*d")[0]?.message).toMatch(/too slow/);
    expect(compile("re:users.*id=\\d+.*x").ok).toBe(true);
    // Even a pattern at the repeat limit runs against a capped slice of a hostile URL.
    const r = compile("re:^a*a*a*b$");
    if (!r.ok) throw new Error("compile");
    expectNearLinear((n) => r.matches(entry({ url: "a".repeat(n) })), 25_000);
  });

  it("rejects bad and risky regexes", () => {
    expect(errors("re:(a+)+$")[0]?.message).toMatch(/too slow/);
    expect(errors("re:(a|aa)+")[0]?.message).toMatch(/too slow/);
    expect(errors("re:[")[0]?.message).toBeTruthy();
    expect(errors("re:" + "a".repeat(600))[0]?.message).toMatch(/longer than/);
  });
});

describe("hostile input", () => {
  it("caps the query length", () => {
    const [e] = errors("a".repeat(MAX_QUERY_CHARS + 1));
    expect(e).toMatchObject({ start: MAX_QUERY_CHARS });
    expect(compile("a".repeat(MAX_QUERY_CHARS)).ok).toBe(true);
  });

  it("parses a maximal query quickly", () => {
    expectNearLinear((n) => {
      const q = Array(n).fill("a").join(" ").slice(0, n);
      expect(compile(q).ok).toBe(true);
    }, MAX_QUERY_CHARS / 4);
  });

  it("handles pathological quoting and dashes", () => {
    expect(compile('"'.repeat(MAX_QUERY_CHARS)).ok).toBe(false);
    expect(compile("-".repeat(MAX_QUERY_CHARS)).ok).toBe(true);
    expect(compile("\\".repeat(1000) + '"').ok).toBe(true);
  });

  it("glob matching is not exponential", () => {
    expectNearLinear((n) => {
      expect(globMatch("*a*a*a*a*a*a*a*a*a*b", "a".repeat(n))).toBe(false);
    }, 500);
  });

  it("rejects oversized wildcard patterns", () => {
    expect(errors(`host:${"*a".repeat(100)}`)[0]?.message).toMatch(/longer than/);
  });

  it("tolerates malformed URLs and long URLs", () => {
    const bad = entry({ url: "not a url" });
    expect(run("host:x", bad)).toBe(false);
    expect(run("-host:x", bad)).toBe(true);
    expect(run("has:params", bad)).toBe(false);
    const huge = entry({ url: `https://a.test/${"x".repeat(1_000_000)}?q=1` });
    expect(run("path:/xx", huge)).toBe(true);
    // Non-regex terms see the whole URL, past any cap.
    const tail = entry({ url: `https://a.test/${"x".repeat(5000)}/end?token=1` });
    expect(run("/end", tail)).toBe(true);
    expect(run("path:*/end", tail)).toBe(true);
    expect(run("has:params", tail)).toBe(true);
    // A regex sees only the first MAX_REGEX_INPUT characters.
    expect(run("re:^https://a.test/x+/end", tail)).toBe(false);
    expect(run("re:^https://a.test/x+", tail)).toBe(true);
    expect(run("re:x+y", huge)).toBe(false);
  });

  it("filters 20k rows fast", () => {
    const r = compile("host:h7.* status:2xx -path:/p/1 re:q=\\d+");
    if (!r.ok) throw new Error("compile");
    const make = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        entry({ url: `https://h${i % 50}.example.com/p/${i}?q=${i}`, status: 200 + (i % 5) }),
      );
    expect(make(20_000).filter(r.matches).length).toBeGreaterThan(0);
    const cache = new Map<number, ReturnType<typeof make>>([
      [5000, make(5000)],
      [20_000, make(20_000)],
    ]);
    expectNearLinear((n) => void (cache.get(n) ?? []).filter(r.matches), 5000);
  });
});

describe("globMatch", () => {
  it.each([
    ["*", "", true],
    ["a*c", "abc", true],
    ["a*c", "ac", true],
    ["a*c", "abd", false],
    ["*.b.c", "a.b.c", true],
    ["*.b.c", "b.c", false],
    ["a**b", "axxb", true],
    ["", "", true],
    ["", "a", false],
  ])("%s vs %s", (p, s, want) => {
    expect(globMatch(p, s)).toBe(want);
  });
});

describe("external regex answers", () => {
  it("lists the distinct patterns of a query", () => {
    const r = compile("re:a -re:b (x) re:a OR re:c");
    if (!r.ok) throw new Error("compile");
    expect(regexSources(r.ast)).toEqual(["a", "b", "c"]);
    expect(regexSources(null)).toEqual([]);
  });

  it("defers to regexTest with the capped input and treats undefined as no match", () => {
    const seen: string[] = [];
    const r = compile("re:users", {
      regexTest: (src, input) => {
        seen.push(`${src}|${input.length}`);
        return input.includes("users") ? true : undefined;
      },
    });
    if (!r.ok) throw new Error("compile");
    expect(r.matches(entry())).toBe(true);
    expect(r.matches(entry({ url: "https://a.test/" + "x".repeat(1000) }))).toBe(false);
    expect(seen[1]).toBe("users|256");
  });

  it("a row without an answer is hidden even under negation", () => {
    const pending = { regexTest: () => undefined };
    for (const q of ["re:foo", "-re:foo", "method:GET -re:foo", "-re:foo OR -re:bar"]) {
      const r = compile(q, pending);
      if (!r.ok) throw new Error(q);
      expect(r.matches(entry())).toBe(false);
    }
    const answered = compile("-re:foo", { regexTest: () => false });
    if (!answered.ok) throw new Error("compile");
    expect(answered.matches(entry())).toBe(true);
  });
});

describe("kind terms", () => {
  const gql = (op: "query" | "mutation" | "subscription", name?: string, extra = {}) =>
    entry({
      kind: { req: "graphql", res: "json", gql: { op, ...(name ? { name } : {}), ...extra } },
    });

  it("kind: matches the request or the response kind", () => {
    expect(run("kind:graphql", gql("query"))).toBe(true);
    expect(run("kind:json", gql("query"))).toBe(true);
    expect(run("kind:html", gql("query"))).toBe(false);
    expect(run("kind:GraphQL", gql("query"))).toBe(true);
    expect(run("-kind:graphql", entry({ kind: { req: "none", res: "html" } }))).toBe(true);
  });

  it("rows without a classification match no kind", () => {
    expect(run("kind:none", entry())).toBe(false);
    expect(run("-kind:json", entry())).toBe(true);
  });

  it("rejects an unknown kind and lists the valid ones", () => {
    expect(errors("kind:nope")[0]?.message).toContain("graphql");
    expect(errors("kind:")[0]?.message).toContain("Missing value");
  });

  it("op: matches the GraphQL operation type", () => {
    expect(run("op:mutation", gql("mutation"))).toBe(true);
    expect(run("op:query", gql("mutation"))).toBe(false);
    expect(run("op:subscription", gql("subscription"))).toBe(true);
    expect(run("op:mutation", entry())).toBe(false);
    expect(errors("op:update")[0]?.message).toContain("mutation");
  });

  it("gql: is a case-insensitive substring of the operation name", () => {
    expect(run("gql:deleteu", gql("mutation", "DeleteUser"))).toBe(true);
    expect(run("gql:other", gql("mutation", "DeleteUser"))).toBe(false);
    expect(run("gql:x", gql("query"))).toBe(false);
    expect(run('gql:"a b"', gql("query", "A b c"))).toBe(true);
  });

  it("a quoted kind-like word is plain text", () => {
    expect(run('"op:foo"', entry({ url: "https://a.test/op:foo" }))).toBe(true);
  });

  it("combines with other terms", () => {
    expect(run("kind:graphql op:mutation", gql("mutation"))).toBe(true);
    expect(run("kind:graphql op:mutation", gql("query"))).toBe(false);
  });

  it("has:mismatch and has:introspection read the kind summary", () => {
    const m = entry({
      kind: {
        req: "none",
        res: "html",
        mismatch: { side: "response", declared: "text/html", looks: "json" },
      },
    });
    expect(run("has:mismatch", m)).toBe(true);
    expect(run("has:mismatch", entry())).toBe(false);
    expect(run("has:introspection", gql("query", undefined, { introspection: true }))).toBe(true);
    expect(run("has:introspection", gql("query"))).toBe(false);
  });
});

describe("tab: and ctx:", () => {
  it("matches a numeric value against the tab id", () => {
    expect(run("tab:7", entry({ tabId: 7 }))).toBe(true);
    expect(run("tab:7", entry({ tabId: 8 }))).toBe(false);
    expect(run("tab:7", entry())).toBe(false);
  });
  it("matches a title substring case-insensitively", () => {
    const e = entry({ tabId: 3, tabTitle: "Admin Console" });
    expect(run("tab:console", e)).toBe(true);
    expect(run('tab:"admin con"', e)).toBe(true);
    expect(run("tab:billing", e)).toBe(false);
  });
  it("treats bare digits as a tab id only, never a title", () => {
    expect(run("tab:7", entry({ tabId: 8, tabTitle: "Report 2017" }))).toBe(false);
    expect(run("tab:2024", entry({ tabId: 1, tabTitle: "Report 2024" }))).toBe(false);
  });
  it("searches titles for a quoted number", () => {
    expect(run('tab:"2024"', entry({ tabId: 1, tabTitle: "Report 2024" }))).toBe(true);
    expect(run('tab:"2024"', entry({ tabId: 2024 }))).toBe(false);
  });
  it("negates and combines", () => {
    expect(run("-tab:7", entry({ tabId: 8 }))).toBe(true);
    expect(run("tab:7 method:POST", entry({ tabId: 7 }))).toBe(false);
  });
  it("matches the capture context", () => {
    expect(run("ctx:iframe", entry({ contextType: "iframe" }))).toBe(true);
    expect(run("ctx:page", entry({ contextType: "iframe" }))).toBe(false);
    expect(run("ctx:WORKER", entry({ contextType: "worker" }))).toBe(true);
  });
  it("rejects empty and unknown values", () => {
    expect(errors("tab:")[0]?.message).toContain("Missing value");
    expect(errors("ctx:popup")[0]?.message).toContain("page, iframe, worker");
  });
});
