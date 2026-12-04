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
