import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../http/bytes";
import { parseCurl } from "./parse-curl";
import { toCurl } from "./to-curl";

const base = {
  method: "GET",
  url: "https://example.com/a?b=1",
  httpVersion: "HTTP/1.1",
  headers: [],
};
const body = (s: string) => ({ base64: bytesToBase64(utf8Encode(s)) });

describe("parseCurl", () => {
  it.each([
    {
      ...base,
      headers: [
        { name: "X-A", value: "1" },
        { name: "X-A", value: "2" },
      ],
    },
    { ...base, method: "POST", body: body("héllo\nworld") },
    { ...base, method: "POST", body: { base64: bytesToBase64(new Uint8Array([0, 1, 255])) } },
    { ...base, method: "POST", body: { base64: bytesToBase64(new Uint8Array([1, 255])) } },
    { ...base, headers: [{ name: "Cookie", value: "s=1" }] },
  ])("round trips $method request", (req) =>
    expect(parseCurl(toCurl(req, { includeSecrets: true }))).toEqual({ ok: true, value: req }),
  );

  it("parses common options and joins data", () => {
    expect(parseCurl(`curl 'https://example.com/x' -H 'X-A: 1' -H 'X-A: 2' -d a=1 -d b=2`)).toEqual(
      {
        ok: true,
        value: {
          ...base,
          url: "https://example.com/x",
          method: "POST",
          headers: [
            { name: "X-A", value: "1" },
            { name: "X-A", value: "2" },
          ],
          body: body("a=1&b=2"),
        },
      },
    );
  });

  it.each([
    "curl 'https://example.com/' -H 'Accept: */*' -H 'Cookie: sid=1' --compressed",
    `curl 'https://example.com/api' -H 'Content-Type: application/json' --data-binary '{"ok":true}'`,
    "curl --url 'https://example.com/search' \\\n  -H 'Accept: */*' \\\n  --data-raw 'q=hello+world'",
  ])("parses browser style command %s", (command) => expect(parseCurl(command).ok).toBe(true));

  it("handles credentials, cookies, user agent, referer and -G", () => {
    const result = parseCurl(
      "curl -G -u user:pass -b 's=1' -A agent -e https://ref.example -d q=a https://example.com",
    );
    expect(result.ok && result.value).toMatchObject({
      method: "GET",
      url: "https://example.com/?q=a",
      headers: [
        { name: "Authorization", value: `Basic ${btoa("user:pass")}` },
        { name: "Cookie", value: "s=1" },
        { name: "User-Agent", value: "agent" },
        { name: "Referer", value: "https://ref.example" },
      ],
    });
  });

  it("decodes ANSI-C quotes and printf binary pipeline", () => {
    expect(parseCurl("curl --url $'https://example.com/\\x41' --data-binary $'a\\n'")).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com/A",
        body: body("a\n"),
      },
    });
    const req = {
      ...base,
      method: "POST",
      body: { base64: bytesToBase64(new Uint8Array([0, 1, 255])) },
    };
    expect(parseCurl(toCurl(req, { includeSecrets: true }))).toEqual({ ok: true, value: req });
  });

  it("rejects unsupported flags and malformed or oversized input", () => {
    expect(parseCurl("curl --wat x")).toMatchObject({
      ok: false,
      error: expect.stringContaining("--wat"),
    });
    expect(parseCurl("")).toMatchObject({ ok: false, error: "expected curl command" });
    expect(parseCurl("   \n\t  ")).toMatchObject({ ok: false, error: "expected curl command" });
    expect(parseCurl("curl -H 'NoColon' https://example.com")).toMatchObject({
      ok: false,
      error: "malformed header",
    });
    expect(parseCurl("curl -X")).toMatchObject({ ok: false, error: "missing value for -X" });
    expect(parseCurl("curl 'unterminated").ok).toBe(false);
    expect(parseCurl('curl "unterminated').ok).toBe(false);
    expect(parseCurl("curl $'unterminated").ok).toBe(false);
    expect(parseCurl("x".repeat(1024 * 1024)).ok).toBe(false);
  });

  it("supports -k/--insecure, -L/--location, --data-ascii, --flag=value and attached short flags", () => {
    const result = parseCurl(
      "curl -k --insecure -L --location --url=https://example.com/p -XPOST -HAccept:text/plain --header='X-B: 2' --data-ascii=a=1 --data-raw='b=2'",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com/p",
        headers: [
          { name: "Accept", value: "text/plain" },
          { name: "X-B", value: "2" },
        ],
        body: body("a=1&b=2"),
      },
    });
  });

  it("encodes Unicode -u credentials as UTF-8 base64", () => {
    const result = parseCurl("curl -u 'user:€' https://example.com");
    expect(result.ok && result.value.headers).toEqual([
      { name: "Authorization", value: `Basic ${bytesToBase64(utf8Encode("user:€"))}` },
    ]);
  });

  it("URL-encodes --data-urlencode values", () => {
    const result = parseCurl(
      "curl https://example.com --data-urlencode 'hello world' --data-urlencode 'q=a&b c' --data-urlencode '=x y'",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: body("hello%20world&q=a%26b%20c&x%20y"),
      },
    });
  });

  it("preserves non-Latin1 Unicode in printf %b and C1 controls in ANSI-C quotes", () => {
    const printfRes = parseCurl(
      "printf '%b' '€\\0000' | curl --data-binary @- https://example.com",
    );
    expect(printfRes).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: { base64: bytesToBase64(new Uint8Array([0xe2, 0x82, 0xac, 0x00])) },
      },
    });
    const c1Req = {
      ...base,
      headers: [{ name: "X-C1", value: "\u0080" }],
    };
    expect(parseCurl(toCurl(c1Req, { includeSecrets: true }))).toEqual({ ok: true, value: c1Req });
  });

  it("rejects CRLF, NUL, and non-token header, method, and URL injection", () => {
    expect(parseCurl("curl -H $'Bad Name: 1' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -H $'X-A: 1\\r\\nInjected: 2' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -H $'X-A: 1\\0' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -b $'a=1\\r\\n' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -A $'ua\\n' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -e $'ref\\0' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -X '' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -X 'GET / HTTP/1.1' https://example.com").ok).toBe(false);
    expect(parseCurl("curl -X $'GET\\r\\n' https://example.com").ok).toBe(false);
    expect(parseCurl("curl $'https://example.com/\\r\\n'").ok).toBe(false);
  });

  it("validates URLs unconditionally and rejects duplicate URLs", () => {
    expect(parseCurl("curl javascript:alert(1)").ok).toBe(false);
    expect(parseCurl("curl file:///etc/passwd").ok).toBe(false);
    expect(parseCurl("curl not-a-url").ok).toBe(false);
    expect(parseCurl("curl --url=https://example.com https://other.example").ok).toBe(false);
    expect(parseCurl("curl --url https://example.com --url https://other.example").ok).toBe(false);
  });

  it("preserves backslashes in double-quoted JSON and skips # comment lines", () => {
    const jsonRes = parseCurl('curl -d "{\\"a\\":\\"x\\ny\\"}" https://example.com');
    expect(jsonRes).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: body('{"a":"x\\ny"}'),
      },
    });
    const warned = toCurl({ ...base, method: "POST", body: { ...body("hi"), truncated: true } });
    expect(warned.startsWith("# WARNING:")).toBe(true);
    expect(parseCurl(warned)).toEqual({
      ok: true,
      value: { ...base, method: "POST", body: body("hi") },
    });
  });

  it("handles -G with existing query params and #hash", () => {
    expect(parseCurl("curl -G -d b=2 'https://example.com/p?a=1#frag'")).toEqual({
      ok: true,
      value: {
        ...base,
        url: "https://example.com/p?a=1&b=2#frag",
      },
    });
  });

  it("preserves UTF-8 BOM bytes and decodes extended ANSI-C and printf escapes", () => {
    const bomRes = parseCurl("curl --data-binary=$'\\xef\\xbb\\xbfhi' https://example.com");
    expect(bomRes).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: { base64: bytesToBase64(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])) },
      },
    });
    const escRes = parseCurl(
      "curl --data-binary $'\\x1\\a\\b\\e\\f\\v\\u0041\\U0001F600\\q' https://example.com",
    );
    expect(escRes).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: {
          base64: bytesToBase64(
            new Uint8Array([
              0x01, 0x07, 0x08, 0x1b, 0x0c, 0x0b, 0x41, 0xf0, 0x9f, 0x98, 0x80, 0x5c, 0x71,
            ]),
          ),
        },
      },
    });
    const pRes = parseCurl(
      "printf '%b' '\\0\\01\\012x' | curl --data-binary @- https://example.com",
    );
    expect(pRes).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: { base64: bytesToBase64(new Uint8Array([0x00, 0x01, 0x0a, 0x78])) },
      },
    });
  });

  it("handles @file, repeated --data-binary, and -G with --data-binary consistently", () => {
    expect(parseCurl("curl -d @secret.txt https://example.com").ok).toBe(false);
    expect(parseCurl("curl --data-ascii @secret.txt https://example.com").ok).toBe(false);
    expect(parseCurl("curl --data-urlencode name@secret.txt https://example.com").ok).toBe(false);
    expect(parseCurl("curl --data-raw @literal https://example.com")).toEqual({
      ok: true,
      value: {
        ...base,
        method: "POST",
        url: "https://example.com",
        body: body("@literal"),
      },
    });
    expect(parseCurl("curl --data-binary a --data-binary b https://example.com").ok).toBe(false);
    expect(parseCurl("curl -G --data-binary a https://example.com").ok).toBe(false);
  });

  describe("real-world snippets", () => {
    it("parses Chrome Copy as cURL", () => {
      const r = parseCurl(
        `curl 'https://example.com/api' \\\n  -H 'accept: */*' \\\n  -H 'content-type: application/json' \\\n  --data-raw '{"a":1}' \\\n  --compressed`,
      );
      expect(r).toMatchObject({
        ok: true,
        value: { method: "POST", url: "https://example.com/api" },
      });
    });

    it("parses Firefox Copy as cURL", () => {
      const r = parseCurl(
        `curl 'https://example.com/x' --compressed -X POST -H 'User-Agent: Mozilla/5.0' -H 'TE: trailers' --data-raw 'a=1'`,
      );
      expect(r).toMatchObject({ ok: true, value: { method: "POST" } });
    });

    it("parses Burp Copy as curl command", () => {
      const r = parseCurl(
        `curl -i -s -k -X $'POST' \\\n -H $'Host: example.com' -H $'Content-Type: text/plain' \\\n --data-binary $'a\\x00b\\r\\n' $'https://example.com/p'`,
      );
      expect(r).toEqual({
        ok: true,
        value: {
          method: "POST",
          url: "https://example.com/p",
          httpVersion: "HTTP/1.1",
          headers: [
            { name: "Host", value: "example.com" },
            { name: "Content-Type", value: "text/plain" },
          ],
          body: { base64: bytesToBase64(new Uint8Array([97, 0, 98, 13, 10])) },
        },
      });
    });

    it.each([
      "-i",
      "--include",
      "-s",
      "--silent",
      "-S",
      "--show-error",
      "-v",
      "--verbose",
      "-k",
      "--insecure",
      "-L",
      "--location",
      "--http1.1",
      "--http2",
      "--compressed",
      "-sSL",
      "-isk",
    ])("ignores %s", (flag) =>
      expect(parseCurl(`curl ${flag} https://example.com/`)).toMatchObject({ ok: true }),
    );

    it("still rejects unknown flags by name", () => {
      expect(parseCurl("curl --frobnicate https://example.com/")).toEqual({
        ok: false,
        error: expect.stringContaining("--frobnicate"),
      });
      expect(parseCurl("curl -sZ https://example.com/")).toEqual({
        ok: false,
        error: expect.stringContaining("-sZ"),
      });
    });
  });

  it('decodes \\" \\? and \\cX in ANSI-C quotes', () => {
    const r = parseCurl(`curl --data-binary $'\\"a\\?\\cA\\cz' https://example.com/`);
    expect(r).toMatchObject({
      ok: true,
      value: { body: { base64: bytesToBase64(new Uint8Array([34, 97, 63, 1, 26])) } },
    });
  });

  it("round trips a 200 KB binary body and rejects a 5 MB command", () => {
    const bin = new Uint8Array(200 * 1024).map((_, i) => (i % 7 === 0 ? 0 : i & 255));
    const req = { ...base, method: "POST", body: { base64: bytesToBase64(bin) } };
    expect(parseCurl(toCurl(req, { includeSecrets: true }))).toEqual({ ok: true, value: req });
    expect(parseCurl(`curl -d '${"a".repeat(5 * 1024 * 1024)}' https://example.com/`)).toEqual({
      ok: false,
      error: "command is too large",
    });
  });

  it("encodes -u without colon and --data-urlencode like curl", () => {
    const r = parseCurl(`curl -u user --data-urlencode "x=!'()*" https://example.com/`);
    expect(r).toMatchObject({
      ok: true,
      value: {
        headers: [{ name: "Authorization", value: `Basic ${bytesToBase64(utf8Encode("user:"))}` }],
        body: { base64: bytesToBase64(utf8Encode("x=%21%27%28%29%2A")) },
      },
    });
  });

  it.each([
    ["curl https://example.com/$(id)", "$("],
    ['curl -H "X: ${HOME}" https://example.com/', "${"],
    ["curl -H 'X: `id`' https://example.com/".replace(/'/g, '"'), "`"],
    ["curl https://example.com/`id`", "`"],
  ])("rejects shell expansion in %s", (cmd, construct) => {
    expect(parseCurl(cmd)).toEqual({
      ok: false,
      error: expect.stringContaining(`shell expansion is not supported: ${construct}`),
    });
  });

  it("keeps expansion text literal in single and ANSI-C quotes or when escaped", () => {
    expect(
      parseCurl(`curl -H 'X: $(id)' -H $'Y: \`a\`' -H "Z: \\$(a)" https://example.com/`),
    ).toMatchObject({
      ok: true,
      value: {
        headers: [
          { name: "X", value: "$(id)" },
          { name: "Y", value: "`a`" },
          { name: "Z", value: "$(a)" },
        ],
      },
    });
  });
});
