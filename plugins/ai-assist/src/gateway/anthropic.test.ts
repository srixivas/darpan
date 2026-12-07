import { describe, expect, it } from "vitest";
import { anthropic } from "./anthropic";
import { INPUT, count, decode, texts } from "./test-helpers";

describe("anthropic adapter", () => {
  it("is a cloud provider with one origin", () => {
    expect(anthropic.group).toBe("cloud");
    expect(anthropic.originsFor(anthropic.base)).toEqual(["https://api.anthropic.com/*"]);
  });
  it("builds a messages request with key, version and browser-access headers", () => {
    const req = anthropic.buildRequest({ ...INPUT, base: anthropic.base });
    expect(req.url).toBe("https://api.anthropic.com/v1/messages");
    expect(req.headers).toMatchObject({
      "x-api-key": "tok-123",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    });
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ model: "m-1", max_tokens: 100, stream: true });
    expect(body.messages[0].content).toBe(INPUT.prompt);
    expect(req.url + req.body).not.toContain("tok-123");
  });
  it("decodes deltas, ignores lifecycle events and stops", () => {
    const out = decode(anthropic, [
      'event: message_start\ndata: {"type":"message_start","message":{}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    expect(texts(out)).toBe("Hi");
    expect(count(out, "done")).toBe(1);
    expect(count(out, "dropped")).toBe(0);
  });
  it("surfaces error events and drops malformed ones", () => {
    expect(
      decode(anthropic, [
        'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
      ]),
    ).toEqual([{ type: "error", message: "Overloaded" }]);
    const out = decode(anthropic, [
      "data: {bad\n\n",
      'data: {"type":"what"}\n\n',
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":7}}\n\n',
    ]);
    expect(count(out, "dropped")).toBe(3);
  });
});
