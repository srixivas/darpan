import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode, type HttpResponse } from "../../shared/http";
import { buildMessageView } from "./message-view";

const res = (body: HttpResponse["body"] | undefined, type = "application/json"): HttpResponse => ({
  status: 200,
  statusText: "OK",
  httpVersion: "HTTP/1.1",
  headers: [{ name: "Content-Type", value: type }],
  ...(body ? { body } : {}),
});

describe("buildMessageView", () => {
  it("splits head and body, pretty prints JSON", () => {
    const v = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(utf8Encode('{"a":1}')) }),
    });
    expect(v.head).toBe("HTTP/1.1 200 OK\r\nContent-Type: application/json");
    expect(v.raw).toBe('{"a":1}');
    expect(v.pretty).toBe('{\n  "a": 1\n}');
    expect(v.binary).toBe(false);
    expect(v.language).toBe("json");
  });
  it("flags binary bodies and renders hex", () => {
    const v = buildMessageView({
      kind: "response",
      message: res({ base64: bytesToBase64(new Uint8Array([0, 1, 2, 255])) }, "image/png"),
    });
    expect(v.binary).toBe(true);
    expect(v.hex).toContain("00 01 02 ff");
  });
  it("reports truncated and unavailable markers", () => {
    expect(
      buildMessageView({ kind: "response", message: res({ base64: "", truncated: true }) }).marker,
    ).toMatch(/truncated/);
    const u = buildMessageView({
      kind: "response",
      message: res({ base64: "", unavailable: "evicted" }),
    });
    expect(u.marker).toMatch(/evicted/);
    expect(u.raw).toBe("");
  });
  it("handles a missing body", () => {
    const v = buildMessageView({ kind: "response", message: res(undefined) });
    expect(v.raw).toBe("");
    expect(v.marker).toBeUndefined();
  });
});
