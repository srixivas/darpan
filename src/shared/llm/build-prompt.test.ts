import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../http/bytes";
import type { Body, HttpRequest, HttpResponse } from "../http/types";
import { buildPrompt } from "./build-prompt";
import type { LlmExchange } from "./types";

const text = (s: string): Body => ({ base64: bytesToBase64(utf8Encode(s)) });

function exchange(over: Partial<HttpRequest> = {}, res: Partial<HttpResponse> = {}): LlmExchange {
  return {
    request: {
      method: "POST",
      url: "https://example.com/api/login?access_token=qtok999&q=1",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Cookie", value: "sid=cookieval123; theme=dark" },
        { name: "Authorization", value: "Bearer abc.def.ghi" },
        { name: "Content-Type", value: "application/json" },
      ],
      body: text('{"user":"bob","password":"hunter2","token":"cookieval123"}'),
      ...over,
    },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Set-Cookie", value: "sid=newsess456; Path=/; HttpOnly" },
        { name: "Content-Type", value: "application/json" },
      ],
      body: text('{"ok":true,"access_token":"respTok789"}'),
      ...res,
    },
    durationMs: 42.4,
  };
}

const build = (ex: LlmExchange, extra = {}) =>
  buildPrompt({ exchanges: [ex], question: "Why is this vulnerable?", ...extra });

describe("buildPrompt", () => {
  it("masks cookies, set-cookie, authorization, token params and secret fields; keeps names", () => {
    const { text: out } = build(exchange());
    for (const raw of [
      "cookieval123",
      "abc.def.ghi",
      "qtok999",
      "hunter2",
      "newsess456",
      "respTok789",
    ]) {
      expect(out).not.toContain(raw);
    }
    expect(out).toContain("theme=<secret-");
    expect(out).toContain("Cookie: sid=<secret-");
    expect(out).toContain("Set-Cookie: sid=<secret-");
    expect(out).toContain("Path=/; HttpOnly");
    expect(out).toContain("Authorization: Bearer <secret-");
    expect(out).toContain("access_token=<secret-");
    expect(out).toContain('"password":"<secret-');
    expect(out).toContain("q=1");
  });

  it("uses one stable placeholder per repeated value", () => {
    const { text: out, secretCount } = build(exchange());
    const cookie = /Cookie: sid=(<secret-\d+>)/.exec(out)?.[1];
    const field = /"token":"(<secret-\d+>)"/.exec(out)?.[1];
    expect(cookie).toBeDefined();
    expect(field).toBe(cookie);
    const auth = /Bearer (<secret-\d+>)/.exec(out)?.[1];
    expect(auth).not.toBe(cookie);
    expect(secretCount).toBe(7);
  });

  it("scrubs a secret echoed into a response body under a non-secret key", () => {
    const ex = exchange(
      {},
      { body: text('{"path":"/api/login?access_token=qtok999&q=1","note":"hello"}') },
    );
    const { text: out } = build(ex);
    expect(out).not.toContain("qtok999");
    expect(out).toContain('"note":"hello"');
  });

  it("states context, method, URL, status, timing and ends with the question", () => {
    const { text: out } = build(exchange());
    expect(out.startsWith("Context: authorized security testing.")).toBe(true);
    expect(out).toContain("POST https://example.com/api/login");
    expect(out).toContain("HTTP/1.1 200 OK, 42 ms");
    expect(out.endsWith("=== Question ===\nWhy is this vulnerable?")).toBe(true);
  });

  it("does not mutate the captured exchange", () => {
    const ex = exchange();
    const before = JSON.stringify(ex);
    build(ex);
    expect(JSON.stringify(ex)).toBe(before);
  });

  it("omits and labels malformed headers, never emitting them", () => {
    const ex = exchange({
      headers: [
        { name: "Bad Name", value: "leak1" },
        { name: "X-A", value: "line1\r\nCookie: leak2" },
        { name: "X-Ok", value: "fine" },
      ],
    });
    const { text: out } = build(ex);
    expect(out).not.toContain("leak1");
    expect(out).not.toContain("leak2");
    expect(out).toContain("X-Ok: fine");
    expect(out).toContain("[2 malformed header(s) omitted]");
  });

  it("omits and labels malformed JSON, binary, multipart and truncated bodies", () => {
    const bad = build(exchange({ body: text('{"password":"leakjson", oops') }));
    expect(bad.text).not.toContain("leakjson");
    expect(bad.text).toContain("<body redacted:");

    const bin = build(
      exchange({}, { body: { base64: bytesToBase64(new Uint8Array([0, 1, 2, 255])) } }),
    );
    expect(bin.text).toContain("<body redacted: 4 bytes");

    const trunc = build(exchange({ body: { ...text('{"a":"rawvalue"}'), truncated: true } }));
    expect(trunc.text).not.toContain("rawvalue");
    expect(trunc.text).toContain("[body omitted: capture was truncated");

    const gone = build(exchange({ body: { base64: "", unavailable: "evicted" } }));
    expect(gone.text).toContain("[body unavailable: evicted]");
  });

  it("labels binary bodies when secrets are included", () => {
    const out = build(
      exchange({}, { body: { base64: bytesToBase64(new Uint8Array([0xff, 0xfe])) } }),
      {
        includeSecrets: true,
      },
    );
    expect(out.text).toContain("[body omitted: binary, 2 bytes]");
  });

  it("truncates an over-long prompt with a visible marker and keeps the question", () => {
    const big = exchange({ body: text("x".repeat(7000)) });
    const many = Array.from({ length: 10 }, () => big);
    const built = buildPrompt({ exchanges: many, question: "Q?", cap: 5000 });
    expect(built.text.length).toBeLessThanOrEqual(5000);
    expect(built.text).toContain("[... prompt truncated:");
    expect(built.text.endsWith("Q?")).toBe(true);
    expect(built.truncated.join(" ")).toContain("omitted (cap 5000)");
  });

  it("truncates a long body within a prompt", () => {
    const out = build(exchange({ body: text("y".repeat(9000)) }));
    expect(out.text).toContain("[... body truncated: 1000 more characters]");
  });

  it("includes secrets only on opt-in and says so", () => {
    const out = build(exchange(), { includeSecrets: true });
    expect(out.secretsIncluded).toBe(true);
    expect(out.text).toContain("WARNING: secrets are included unredacted");
    expect(out.text).toContain("Bearer abc.def.ghi");
    expect(out.text).toContain("sid=cookieval123");
    expect(build(exchange()).secretsIncluded).toBe(false);
  });

  it("handles a pending request with no response", () => {
    const ex = exchange();
    delete ex.response;
    expect(build(ex).text).toContain("[no response yet]");
    expect(build({ ...ex, error: "net::ERR_FAILED" }).text).toContain(
      "[no response: net::ERR_FAILED]",
    );
  });

  it("numbers placeholders across exchanges", () => {
    const built = buildPrompt({
      exchanges: [exchange(), exchange()],
      question: "",
    });
    expect(built.text).toContain("=== Exchange 2 of 2 ===");
    expect(built.secretCount).toBe(7);
    expect(built.text).toContain("(none)");
  });
});

describe("buildPrompt scrub and value detection (review findings)", () => {
  const pw = "pa55word&x y/z+q";
  const echoes = (v: string): string[] => [
    v,
    encodeURIComponent(v),
    encodeURIComponent(v).toLowerCase(),
    encodeURIComponent(v).replaceAll("%20", "+"),
    JSON.stringify(v).slice(1, -1).replaceAll("/", "\\/"),
    v.replace(/&/g, "&amp;"),
    btoa(v),
    btoa(v).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""),
  ];

  it("replaces every encoded copy of a masked value, including in headers", () => {
    const body = JSON.stringify({ password: pw, echo: echoes(pw).join(" | ") });
    const ex = exchange(
      { body: text(body) },
      {
        headers: [{ name: "X-Echo", value: echoes(pw)[1] as string }],
        body: text(echoes(pw).join("\n")),
      },
    );
    const out = build(ex).text;
    for (const variant of echoes(pw)) expect(out).not.toContain(variant);
    expect(out).not.toContain("pa55word");
  });

  it("does not value-scrub short values or scalars, and never corrupts placeholders", () => {
    const ex = exchange(
      {
        body: text('{"password":"abc12","pin":1234,"token":"true","secure":true,"n":"abc"}'),
        headers: [{ name: "X-Note", value: "abc12 1234 true" }],
      },
      { body: text("true 1234 abc12") },
    );
    const out = build(ex).text;
    expect(out).toContain("X-Note: abc12 1234 true");
    expect(out).toContain('"secure":true');
    expect(out).not.toMatch(/<<|<secret-\d+>-/);
    expect(out).toMatch(/"password":"<secret-\d+>"/);
  });

  it("is single-pass: a value inside a placeholder name does not rewrite it", () => {
    const out = build(
      exchange({ body: text('{"password":"secret-1","other_token":"another1"}') }),
    ).text;
    expect(out).not.toMatch(/<<secret/);
    expect(out).toContain('"password":"<secret-1>"');
  });

  it("handles a 1 MB body in linear time", () => {
    const big = "lorem ipsum ".repeat(70_000);
    const start = Date.now();
    const built = build(exchange({}, { body: text(`{"password":"hunter2hunter2","x":"${big}"}`) }));
    expect(Date.now() - start).toBeLessThan(3000);
    expect(built.text).toContain("body truncated");
  });

  it("scrubs before cutting, so no fragment of a secret straddles the cap", () => {
    const secret = "ZyXwVu9876ZyXw";
    const filler = "a ".repeat(3995);
    const body = `{"password":"${secret}","pad":"${filler}${secret}"}`;
    const out = build(exchange({}, { body: text(body) })).text;
    expect(out).not.toContain("ZyXw");
    expect(out).not.toMatch(/<secret(-\d*)?\n/);
  });

  it("masks credentials by value under neutral keys and in URL-valued headers", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
    const ex = exchange(
      { url: "https://example.com/reset/a8Fk29xQp0Lm3Zr7" },
      {
        headers: [{ name: "Location", value: "https://example.com/cb?code=1&token=locsecret99" }],
        body: text(`{"data":"${jwt}","id":"123e4567-e89b-12d3-a456-426614174000"}`),
      },
    );
    const out = build(ex).text;
    expect(out).not.toContain("locsecret99");
    expect(out).not.toContain("eyJhbGci");
    expect(out).not.toContain("a8Fk29xQp0Lm3Zr7");
    expect(out).toContain("123e4567-e89b-12d3-a456-426614174000");
  });

  it("labels a body truncated to zero bytes as truncated", () => {
    const out = build(exchange({ body: { base64: "", truncated: true } })).text;
    expect(out).toContain("[body omitted: capture was truncated");
  });
});

describe("tab title in copies", () => {
  const titled = { ...exchange(), tabTitle: "Payroll - Jane Doe" };
  it("is omitted from a redacted copy", () => {
    const out = buildPrompt({ exchanges: [titled], question: "" });
    expect(out.text).not.toContain("Payroll");
    expect(out.text).not.toContain("Tab:");
  });
  it("appears only when the user opts in to secrets", () => {
    const out = buildPrompt({ exchanges: [titled], question: "", includeSecrets: true });
    expect(out.text).toContain("Tab: Payroll - Jane Doe");
  });
  it("does not mutate the captured exchange", () => {
    buildPrompt({ exchanges: [titled], question: "" });
    expect(titled.tabTitle).toBe("Payroll - Jane Doe");
  });
});
