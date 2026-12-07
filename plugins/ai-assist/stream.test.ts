import { describe, expect, it } from "vitest";
import { createSseParser, createStreamDecoder, type StreamOutput } from "./stream";
import type { ProviderId } from "./providers";

function decodeAll(id: ProviderId, chunks: string[]): StreamOutput[] {
  const d = createStreamDecoder(id);
  return [...chunks.flatMap((c) => d.feed(c)), ...d.end()];
}
const texts = (out: StreamOutput[]) =>
  out.flatMap((o) => (o.type === "text" ? [o.text] : [])).join("");
const count = (out: StreamOutput[], type: StreamOutput["type"]) =>
  out.filter((o) => o.type === type).length;

describe("createSseParser", () => {
  it("splits events across chunk boundaries and CRLF", () => {
    const p = createSseParser();
    expect(p.feed("event: a\r\nda")).toEqual([]);
    expect(p.feed("ta: 1\r\ndata: 2\r\n\r\ndata: 3\n")).toEqual([{ event: "a", data: "1\n2" }]);
    expect(p.end()).toEqual([{ event: "", data: "3" }]);
  });

  it("ignores comments and blank events", () => {
    const p = createSseParser();
    expect(p.feed(": OPENROUTER PROCESSING\n\n\n\ndata:x\n\n")).toEqual([{ event: "", data: "x" }]);
  });
});

describe("createStreamDecoder", () => {
  it("decodes OpenAI-style deltas and [DONE]", () => {
    const out = decodeAll("openai", [
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    expect(texts(out)).toBe("Hello");
    expect(count(out, "done")).toBe(1);
    expect(count(out, "dropped")).toBe(0);
  });

  it("decodes OpenRouter (OpenAI-compatible with comments)", () => {
    const out = decodeAll("openrouter", [
      ": OPENROUTER PROCESSING\n\n",
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
    ]);
    expect(texts(out)).toBe("ok");
  });

  it("decodes Anthropic deltas, stop and error events", () => {
    const out = decodeAll("anthropic", [
      'event: message_start\ndata: {"type":"message_start","message":{}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
      'event: ping\ndata: {"type":"ping"}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    expect(texts(out)).toBe("Hi");
    expect(count(out, "done")).toBe(1);
    const err = decodeAll("anthropic", [
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
    ]);
    expect(err).toContainEqual({ type: "error", message: "Overloaded" });
  });

  it("decodes Gemini candidates", () => {
    const out = decodeAll("gemini", [
      'data: {"candidates":[{"content":{"parts":[{"text":"A"},{"text":"B"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"C"}]},"finishReason":"STOP"}]}\n\n',
    ]);
    expect(texts(out)).toBe("ABC");
  });

  it("drops malformed events with a message and keeps going", () => {
    const out = decodeAll("openai", [
      "data: {not json\n\n",
      'data: {"choices":"nope"}\n\n',
      'data: {"choices":[{"delta":{"content":5}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"fine"}}]}\n\n',
    ]);
    expect(texts(out)).toBe("fine");
    expect(count(out, "dropped")).toBe(3);
  });

  it("surfaces provider error objects in the stream", () => {
    const out = decodeAll("openai", ['data: {"error":{"message":"rate limited"}}\n\n']);
    expect(out).toContainEqual({ type: "error", message: "rate limited" });
  });

  it("never yields markup from an HTML page", () => {
    const out = decodeAll("openai", ["<!doctype html><html><body><h1>502</h1></body></html>\n"]);
    expect(texts(out)).toBe("");
  });

  it("yields model text only as literal strings", () => {
    const out = decodeAll("openai", [
      'data: {"choices":[{"delta":{"content":"<img src=x onerror=alert(1)>"}}]}\n\n',
    ]);
    expect(out).toEqual([{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
  });

  it("handles empty and huge input", () => {
    expect(decodeAll("gemini", [])).toEqual([]);
    const big = "x".repeat(200_000);
    const out = decodeAll("openai", [`data: {"choices":[{"delta":{"content":"${big}"}}]}\n\n`]);
    expect(texts(out).length).toBe(200_000);
  });
});
