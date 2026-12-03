import { describe, expect, it } from "vitest";
import { classifyAuth } from "./classify";

const req = (headers: [string, string][] = [], url = "https://example.com/a") => ({
  url,
  headers: headers.map(([name, value]) => ({ name, value })),
});

describe("classifyAuth", () => {
  it("is unauthn with no credentials", () => {
    expect(classifyAuth(req([["Accept", "*/*"]]))).toEqual({ state: "unauthn", signals: [] });
  });

  it("reports the Authorization scheme without the secret", () => {
    const r = classifyAuth(req([["authorization", "Bearer s3cret-token"]]));
    expect(r).toEqual({
      state: "authn",
      signals: [{ kind: "authorization", scheme: "Bearer" }],
    });
    expect(JSON.stringify(r)).not.toContain("s3cret");
  });

  it("never echoes a raw token sent without a scheme", () => {
    const r = classifyAuth(req([["Authorization", "abc123secret"]]));
    expect(r.signals).toEqual([{ kind: "authorization", scheme: "other" }]);
    expect(JSON.stringify(r)).not.toContain("abc123");
  });

  it("recognises schemes case-insensitively", () => {
    expect(classifyAuth(req([["AUTHORIZATION", "bEaReR x"]])).signals).toEqual([
      { kind: "authorization", scheme: "Bearer" },
    ]);
  });

  it("handles Proxy-Authorization", () => {
    expect(classifyAuth(req([["Proxy-Authorization", "Basic dXNlcjpwdw=="]])).signals).toEqual([
      { kind: "proxy-authorization", scheme: "Basic" },
    ]);
  });

  it("counts cookies and ignores empty segments", () => {
    expect(classifyAuth(req([["Cookie", "a=1; b=2;; c=3;"]])).signals).toEqual([
      { kind: "cookie", count: 3 },
    ]);
  });

  it("treats an empty or blank Cookie as unauthn", () => {
    expect(classifyAuth(req([["Cookie", ""]])).state).toBe("unauthn");
    expect(classifyAuth(req([["Cookie", " ; ;"]])).state).toBe("unauthn");
  });

  it("sums duplicate Cookie headers and reports duplicate credential headers once", () => {
    const r = classifyAuth(
      req([
        ["Cookie", "a=1"],
        ["cookie", "b=2; c=3"],
        ["X-API-Key", "k1"],
        ["x-api-key", "k2"],
      ]),
    );
    expect(r.signals).toEqual([
      { kind: "header", name: "x-api-key" },
      { kind: "cookie", count: 3 },
    ]);
  });

  it.each([
    "X-API-Key",
    "X-Auth-Token",
    "X-Access-Token",
    "X-Session-Token",
    "X-CSRF-Token",
    "X-Amz-Security-Token",
  ])("detects %s", (name) => {
    expect(classifyAuth(req([[name.toUpperCase(), "v"]])).signals).toEqual([
      { kind: "header", name: name.toLowerCase() },
    ]);
  });

  it("does not match lookalike headers", () => {
    const r = classifyAuth(
      req([
        ["X-API-Keyboard", "v"],
        ["X-Api-Key-Id", "v"],
        ["Authorization-Info", "v"],
        ["Cookies", "a=1"],
      ]),
    );
    expect(r.state).toBe("unauthn");
  });

  it("ignores credential headers with empty values", () => {
    expect(
      classifyAuth(
        req([
          ["Authorization", "  "],
          ["X-API-Key", ""],
        ]),
      ).state,
    ).toBe("unauthn");
  });

  it("detects query parameters case-insensitively and percent-decoded", () => {
    const r = classifyAuth(req([], "https://example.com/a?x=1&Access_Token=abc&%61pi_key=z&sid=1"));
    expect(r.signals).toEqual([
      { kind: "query", name: "access_token" },
      { kind: "query", name: "api_key" },
      { kind: "query", name: "sid" },
    ]);
  });

  it("does not match lookalike or empty query parameters or the fragment", () => {
    const r = classifyAuth(
      req([], "https://example.com/a?tokens=1&mytoken=2&token=&auth&xsid=3#token=abc"),
    );
    expect(r.state).toBe("unauthn");
  });

  it("survives malformed percent-encoding", () => {
    expect(classifyAuth(req([], "https://example.com/?%E0%A4%A=1&token=x")).signals).toEqual([
      { kind: "query", name: "token" },
    ]);
  });

  it("tolerates malformed names and huge values", () => {
    const huge = "a=1; ".repeat(100000);
    const r = classifyAuth(
      req([
        ["", "x"],
        ["Cookie", huge],
        ["Authorization", "B".repeat(1e6)],
      ]),
    );
    expect(r.state).toBe("authn");
    expect(r.signals).toContainEqual({ kind: "authorization", scheme: "other" });
    const c = r.signals.find((s) => s.kind === "cookie");
    expect(c && "count" in c && c.count).toBeGreaterThan(0);
  });

  it("combines several signals", () => {
    const r = classifyAuth(
      req(
        [
          ["Authorization", "Bearer x"],
          ["Cookie", "a=1"],
        ],
        "https://example.com/?jwt=zzz",
      ),
    );
    expect(r.signals.map((s) => s.kind)).toEqual(["authorization", "cookie", "query"]);
  });
});
