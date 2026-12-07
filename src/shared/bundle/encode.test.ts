import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import { BUNDLE_BYTE_CAP, encodeBundle } from "./encode";
import { checkEnvelope } from "./envelope";
import { renderMarkdown } from "./markdown";
import type { BundleInput } from "./types";

const b64 = (s: string): string => bytesToBase64(utf8Encode(s));
const AT = new Date("2026-01-02T03:04:05.000Z");

function exchange(over: Partial<BundleInput> = {}): BundleInput {
  return {
    request: {
      method: "POST",
      url: "https://example.com/login?access_token=tok-url-123456",
      httpVersion: "HTTP/1.1",
      headers: [
        { name: "Authorization", value: "Bearer abc.def-secretvalue" },
        { name: "Cookie", value: "sid=cookiesecret99" },
        { name: "Accept", value: "*/*" },
      ],
      body: { base64: b64('{"user":"bob","password":"pw-secret-1"}') },
    },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Set-Cookie", value: "sid=cookiesecret99; Path=/" }],
      body: { base64: b64('{"ok":true,"note":"héllo ✓"}') },
    },
    durationMs: 12,
    tabTitle: "Private Tab Title",
    incognito: false,
    ...over,
  };
}

function ok(inputs: BundleInput[], opts = {}) {
  const r = encodeBundle(inputs, { exportedAt: AT, ...opts });
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("encodeBundle", () => {
  it("writes the versioned envelope and base64 bodies that decode losslessly", () => {
    const { bundle } = ok([exchange()]);
    expect(bundle.format).toBe("darpan-bundle");
    expect(bundle.version).toBe(1);
    expect(bundle.exportedAt).toBe("2026-01-02T03:04:05.000Z");
    expect(bundle.redacted).toBe(true);
    const body = bundle.entries[0]?.response?.body;
    expect(body && "data" in body).toBe(true);
    if (body && "data" in body) {
      expect(utf8Decode(base64ToBytes(body.data))).toBe('{"ok":true,"note":"héllo ✓"}');
      expect(body.bytes).toBe(base64ToBytes(body.data).length);
    }
  });

  it("removes every secret and leaves placeholders; the same value keeps one placeholder", () => {
    const { json, bundle } = ok([exchange()]);
    for (const raw of [
      "tok-url-123456",
      "abc.def-secretvalue",
      "cookiesecret99",
      "pw-secret-1",
      "Private Tab Title",
    ]) {
      expect(json).not.toContain(raw);
    }
    expect(json).toContain("<secret-");
    expect(bundle.summary.secretsRedacted).toBeGreaterThan(0);
    expect(JSON.stringify(bundle.entries[0]?.request.headers)).toContain("Accept");
  });

  it("scrubs a secret echoed in an exchange where no key names it", () => {
    const first = exchange({
      response: {
        status: 200,
        statusText: "OK",
        httpVersion: "HTTP/1.1",
        headers: [],
        body: { base64: b64("echo cookiesecret99 here") },
      },
    });
    expect(ok([first]).json).not.toContain("cookiesecret99");
  });

  it("labels binary, truncated and unavailable bodies and never inlines them", () => {
    const bin = bytesToBase64(new Uint8Array([0, 1, 2, 255, 254]));
    const { bundle, json } = ok([
      exchange({
        request: {
          method: "PUT",
          url: "https://example.com/up",
          httpVersion: "HTTP/1.1",
          headers: [],
          body: { base64: bin },
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "HTTP/1.1",
          headers: [],
          body: { base64: b64("partial"), truncated: true },
        },
      }),
      exchange({
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          headers: [],
          body: { base64: "", unavailable: "evicted" },
        },
      }),
    ]);
    expect(bundle.entries[0]?.request.body).toEqual({ omitted: "binary", bytes: 5 });
    expect(bundle.entries[0]?.response?.body).toEqual({ omitted: "truncated" });
    expect(bundle.entries[1]?.response?.body).toEqual({
      omitted: "unavailable",
      reason: "evicted",
    });
    expect(bundle.summary.bodiesOmitted).toBe(3);
    expect(json).not.toContain(bin);
    expect(json).not.toContain(b64("partial"));
  });

  it("labels a body that is not valid base64 instead of throwing", () => {
    const { bundle, json } = ok([
      exchange({
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          headers: [],
          body: { base64: "!!not base64!!" },
        },
      }),
    ]);
    expect(bundle.entries[0]?.response?.body).toEqual({
      omitted: "unavailable",
      reason: "body is not valid base64",
    });
    expect(json).not.toContain("!!not base64!!");
  });

  it("drops malformed headers and counts them instead of emitting them", () => {
    const { bundle, json } = ok([
      exchange({
        request: {
          method: "GET",
          url: "https://example.com/",
          httpVersion: "HTTP/1.1",
          headers: [
            { name: "Bad Name", value: "x" },
            { name: "X-Evil", value: "a\r\nInjected: 1" },
            { name: "X-Ok", value: "fine" },
          ],
        },
      }),
    ]);
    expect(bundle.entries[0]?.request.headers).toEqual([{ name: "X-Ok", value: "fine" }]);
    expect(bundle.summary.headersOmitted).toBe(2);
    expect(json).not.toContain("Injected");
  });

  it("rejects an empty selection with a clear message", () => {
    const r = encodeBundle([]);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Nothing to export") });
  });

  it("rejects input over the byte cap and over the entry cap", () => {
    const big = exchange({
      response: {
        status: 200,
        statusText: "OK",
        httpVersion: "h2",
        headers: [],
        body: { base64: b64("a".repeat(5000)) },
      },
    });
    const bytes = encodeBundle([big], { byteCap: 1000 });
    expect(bytes).toEqual({ ok: false, error: expect.stringContaining("too large") });
    const many = encodeBundle([exchange(), exchange(), exchange()], { entryCap: 2 });
    expect(many).toEqual({ ok: false, error: expect.stringContaining("Too many") });
    expect(BUNDLE_BYTE_CAP).toBeGreaterThan(1000);
  });

  it("excludes incognito and unknown entries (fail closed) and says so", () => {
    const { incognito: _unknown, ...unknown } = exchange();
    void _unknown;
    const { bundle } = ok([exchange(), exchange({ incognito: true }), unknown]);
    expect(bundle.entries).toHaveLength(1);
    expect(bundle.summary.excludedIncognitoOrUnknown).toBe(2);
    const r = encodeBundle([exchange({ incognito: true })]);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("Incognito") });
  });

  it("counts bodies that were never loaded in History", () => {
    const { bundle } = ok([
      exchange({
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          headers: [],
          body: { base64: "", unavailable: "not loaded" },
        },
      }),
    ]);
    expect(bundle.entries[0]?.response?.body).toEqual({
      omitted: "unavailable",
      reason: "not loaded",
    });
    expect(bundle.summary.bodiesNotLoaded).toBe(1);
  });

  it("does not mutate its input", () => {
    const input = exchange();
    const before = JSON.stringify(input);
    ok([input]);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("keeps a failed exchange without a response", () => {
    const { bundle } = ok([
      { request: exchange().request, error: "net::ERR_FAILED", incognito: false },
    ]);
    expect(bundle.entries[0]?.response).toBeUndefined();
    expect(bundle.entries[0]?.error).toBe("net::ERR_FAILED");
  });
});

describe("renderMarkdown", () => {
  it("renders one section per exchange from the redacted data only", () => {
    const { bundle } = ok([exchange(), exchange()]);
    const md = renderMarkdown(bundle);
    expect(md.match(/^## \d+\./gm)).toHaveLength(2);
    expect(md).not.toContain("cookiesecret99");
    expect(md).toContain("héllo ✓");
  });

  it("keeps a heading URL and an error on one line with inline code", () => {
    const { bundle } = ok([
      exchange({ response: undefined, error: "bad_thing\nnext *line*" } as never),
    ]);
    const md = renderMarkdown(bundle);
    expect(md).toContain("no response: ` bad_thing next *line* `");
    expect(md).toMatch(/^## 1\. ` POST https:\/\/example.com\/login[^\n]* `$/m);
  });

  it("uses a fence a body cannot close", () => {
    const { bundle } = ok([
      exchange({
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "h2",
          headers: [],
          body: { base64: b64("x ```` y") },
        },
      }),
    ]);
    expect(renderMarkdown(bundle)).toContain("`````\nx ```` y\n`````");
  });
});

describe("checkEnvelope", () => {
  it("accepts the bundle format and rejects other formats and versions", () => {
    const { bundle } = ok([exchange()]);
    expect(checkEnvelope(bundle, "darpan-bundle", 1)).toEqual({ ok: true });
    expect(checkEnvelope({ ...bundle, format: "other-format" }, "darpan-bundle", 1).ok).toBe(false);
    expect(checkEnvelope({ ...bundle, version: 2 }, "darpan-bundle", 1).ok).toBe(false);
    expect(checkEnvelope(null, "darpan-bundle", 1).ok).toBe(false);
  });
});
