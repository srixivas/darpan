import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import type { Body, Header } from "../http/types";
import { redactBody } from "./redact-body";

const BOM = String.fromCharCode(0xfeff);
const text = (s: string): Body => ({ base64: bytesToBase64(utf8Encode(s)) });
const read = (b: Body | undefined): string => utf8Decode(base64ToBytes(b?.base64 ?? "")) ?? "";
const ct = (v: string): Header[] => [{ name: "Content-Type", value: v }];
const FORM = ct("application/x-www-form-urlencoded");
const JSON_CT = ct("application/json");
const run = (s: string, h: Header[] = []) => redactBody(text(s), h);
const omitted = (n: number) => `<body redacted: ${n} bytes, not parsed>`;

describe("form bodies", () => {
  it("redacts known fields by name, keeps the rest, and is targeted", () => {
    const r = run("user=bob&password=hunter2&Access_Token=t%20k&x=1", FORM);
    expect(read(r.body)).toBe("user=bob&password=<redacted>&Access_Token=<redacted>&x=1");
    expect(r.omitted).toBe(false);
  });

  it("matches key names only, with camelCase, dots and duplicates", () => {
    const r = run(
      "note=password&mode=token&new_password=a&new_password=b&clientSecret=c&_csrf=d",
      FORM,
    );
    expect(read(r.body)).toBe(
      "note=password&mode=token&new_password=<redacted>&new_password=<redacted>&clientSecret=<redacted>&_csrf=<redacted>",
    );
  });

  it("is sniffed without a content type or with a wrong one", () => {
    expect(read(run("password=x&a=1").body)).toBe("password=<redacted>&a=1");
    expect(read(run("password=x&a=1", ct("text/plain")).body)).toBe("password=<redacted>&a=1");
  });

  it("returns the very same body object when nothing matched", () => {
    const b = text("a=1&b=2");
    expect(redactBody(b, FORM).body).toBe(b);
  });
});

describe("json bodies", () => {
  it("redacts top-level and nested fields of any value type", () => {
    const r = run(
      '{"user":"bob","password":"p","n":{"clientSecret":"c","l":[{"otp":123456}]},"credentials":{"a":1}}',
      JSON_CT,
    );
    expect(read(r.body)).toBe(
      '{"user":"bob","password":"<redacted>","n":{"clientSecret":"<redacted>","l":[{"otp":"<redacted>"}]},"credentials":"<redacted>"}',
    );
  });

  it("sniffs JSON under text/plain, octet-stream, no type, and after a BOM or whitespace", () => {
    const j = '{"accessToken":"t"}';
    for (const h of [ct("text/plain;charset=UTF-8"), ct("application/octet-stream"), []]) {
      expect(read(run(j, h).body)).toBe('{"accessToken":"<redacted>"}');
    }
    expect(read(run(`${BOM} \n${j}`).body)).toBe(`${BOM} \n{"accessToken":"<redacted>"}`);
    expect(read(run('[{"password":"p"}]').body)).toBe('[{"password":"<redacted>"}]');
  });

  it("keeps large integers, key order, formatting and __proto__ when redacting", () => {
    const src =
      '{ "b": 12345678901234567890,\n  "__proto__": {"x":1}, "password": "p", "a": 1.50e3 }';
    expect(read(run(src, JSON_CT).body)).toBe(
      '{ "b": 12345678901234567890,\n  "__proto__": {"x":1}, "password": "<redacted>", "a": 1.50e3 }',
    );
  });

  it("copies the original bytes exactly when nothing matched", () => {
    const b = text('{ "a" :  12345678901234567890 , "keyboard":"x" }');
    expect(redactBody(b, JSON_CT).body).toBe(b);
  });

  it("handles escaped keys and strings containing quotes", () => {
    expect(read(run('{"pass\\u0077ord":"a\\"b","n":"{\\"password\\":1}"}').body)).toBe(
      '{"pass\\u0077ord":"<redacted>","n":"{\\"password\\":1}"}',
    );
  });

  it("fails closed on invalid, truncated, too deep or huge JSON", () => {
    const deep = `${'{"a":'.repeat(100)}1${"}".repeat(100)}`;
    for (const s of ['{"password": ', '{"a":1,}', '{"a":1} x', "[1,2", deep]) {
      expect(read(run(s, JSON_CT).body)).toBe(omitted(utf8Encode(s).length));
      expect(run(s, JSON_CT).omitted).toBe(true);
    }
    const huge = `{"a":"${"x".repeat(2_000_000)}"}`;
    expect(read(run(huge).body)).toBe(omitted(huge.length + 0));
  });

  it("does not null primitives at the depth cap", () => {
    const edge = `${"[".repeat(25)}7${"]".repeat(25)}`;
    expect(read(run(edge).body)).toBe(omitted(edge.length));
  });
});

describe("opaque, multipart and binary bodies", () => {
  it("keeps clearly harmless text byte for byte", () => {
    const t = text("hello world, nothing to see");
    expect(redactBody(t, ct("text/plain"))).toEqual({ body: t, omitted: false });
  });

  it("omits opaque text that mentions a credential word", () => {
    for (const s of [
      "<login><password>x</password></login>",
      "mutation { login(accessToken: 1) }",
    ]) {
      expect(read(run(s, ct("text/xml")).body)).toBe(omitted(s.length));
    }
  });

  it("omits multipart and binary bodies", () => {
    const mp = "--b\r\nContent-Disposition: form-data; name=a\r\n\r\nx\r\n--b--";
    expect(read(run(mp, ct("multipart/form-data; boundary=b")).body)).toBe(omitted(mp.length));
    const bin: Body = { base64: bytesToBase64(new Uint8Array([0, 255, 1])) };
    const r = redactBody(bin, ct("application/octet-stream"));
    expect(read(r.body)).toBe(omitted(3));
    expect(r.omitted).toBe(true);
    const invalid: Body = { base64: bytesToBase64(new Uint8Array([0xff, 0xfe, 0x41])) };
    expect(redactBody(invalid, []).omitted).toBe(true);
  });

  it("passes empty, missing and unavailable bodies through", () => {
    expect(redactBody(undefined, [])).toEqual({ body: undefined, omitted: false });
    const empty = text("");
    expect(redactBody(empty, FORM)).toEqual({ body: empty, omitted: false });
    const un: Body = { base64: "", unavailable: "x" };
    expect(redactBody(un, [])).toEqual({ body: un, omitted: false });
  });
});
