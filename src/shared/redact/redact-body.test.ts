import { describe, expect, it } from "vitest";
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from "../http/bytes";
import type { Body, Header } from "../http/types";
import { redactBody } from "./redact-body";

const text = (s: string): Body => ({ base64: bytesToBase64(utf8Encode(s)) });
const read = (b: Body | undefined): string => utf8Decode(base64ToBytes(b?.base64 ?? "")) ?? "";
const ct = (v: string): Header[] => [{ name: "Content-Type", value: v }];
const FORM = ct("application/x-www-form-urlencoded");
const JSON_CT = ct("application/json; charset=utf-8");

describe("redactBody form", () => {
  it("redacts known fields and keeps the rest", () => {
    const r = redactBody(text("user=bob&password=hunter2&Access_Token=t%20k&x=1"), FORM);
    expect(read(r.body)).toBe("user=bob&password=<redacted>&Access_Token=<redacted>&x=1");
    expect(r.complete).toBe(true);
  });

  it("matches key names only", () => {
    const r = redactBody(text("note=password&mode=token&pwd2=ok&session=s1"), FORM);
    expect(read(r.body)).toBe("note=password&mode=token&pwd2=ok&session=<redacted>");
  });

  it("handles encoded names, duplicates and valueless keys", () => {
    const r = redactBody(text("api%5Fkey=1&api_key=2&otp&secret="), FORM);
    expect(read(r.body)).toBe("api%5Fkey=<redacted>&api_key=<redacted>&otp&secret=<redacted>");
  });
});

describe("redactBody json", () => {
  it("redacts top-level and nested fields, any value type", () => {
    const src = { user: "bob", password: "p", n: { client_secret: "c", list: [{ otp: 123456 }] } };
    const r = redactBody(text(JSON.stringify(src)), JSON_CT);
    expect(JSON.parse(read(r.body))).toEqual({
      user: "bob",
      password: "<redacted>",
      n: { client_secret: "<redacted>", list: [{ otp: "<redacted>" }] },
    });
    expect(r.complete).toBe(true);
  });

  it.each([
    "password",
    "passwd",
    "pwd",
    "secret",
    "client_secret",
    "token",
    "access_token",
    "refresh_token",
    "id_token",
    "api_key",
    "apikey",
    "session",
    "otp",
  ])("redacts %s", (k) => {
    const r = redactBody(text(JSON.stringify({ [k.toUpperCase()]: "v" })), JSON_CT);
    expect(read(r.body)).toContain("<redacted>");
  });

  it("keeps secret-looking values under other keys", () => {
    const body = text(JSON.stringify({ note: "password", jwt: "a.b.c" }));
    expect(read(redactBody(body, JSON_CT).body)).toBe(read(body));
  });

  it("works for +json and a missing content type", () => {
    const b = text('{"token":"t"}');
    expect(read(redactBody(b, ct("application/vnd.api+json")).body)).toContain("<redacted>");
    expect(read(redactBody(b, []).body)).toContain("<redacted>");
  });

  it("flags deep, huge or malformed json as not redacted", () => {
    const deep = `${'{"a":'.repeat(100)}1${"}".repeat(100)}`;
    expect(redactBody(text(deep), JSON_CT).complete).toBe(false);
    expect(redactBody(text(`{"a":"${"x".repeat(2_000_000)}"}`), JSON_CT).complete).toBe(false);
    const bad = text('{"password": ');
    expect(redactBody(bad, JSON_CT)).toEqual({ body: bad, complete: false });
  });
});

describe("redactBody other", () => {
  it("leaves multipart and binary untouched and flags them", () => {
    const mp = text("--b\r\nContent-Disposition: form-data; name=password\r\n\r\nx\r\n--b--");
    expect(redactBody(mp, ct("multipart/form-data; boundary=b"))).toEqual({
      body: mp,
      complete: false,
    });
    const bin: Body = { base64: bytesToBase64(new Uint8Array([0, 255, 1])) };
    expect(redactBody(bin, ct("application/octet-stream"))).toEqual({ body: bin, complete: false });
  });

  it("passes plain text, empty and missing bodies through as complete", () => {
    const t = text("hello");
    expect(redactBody(t, ct("text/plain"))).toEqual({ body: t, complete: true });
    expect(redactBody(undefined, [])).toEqual({ body: undefined, complete: true });
    expect(redactBody(text(""), FORM).complete).toBe(true);
  });
});
