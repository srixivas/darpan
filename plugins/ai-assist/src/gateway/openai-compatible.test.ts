import { describe, expect, it } from "vitest";
import { openAiCompatibleProvider } from "./openai-compatible";
import { INPUT, count, decode, texts } from "./test-helpers";

const p = openAiCompatibleProvider({
  id: "x",
  label: "X",
  group: "cloud",
  base: "https://x.example",
  origins: ["https://x.example/*"],
  path: "/v1/chat/completions",
  defaultModel: "m",
  thirdParty: false,
  outputCapField: "max_tokens",
});

describe("openAiCompatibleProvider", () => {
  it("builds a streaming chat request with a bearer token", () => {
    const req = p.buildRequest(INPUT);
    expect(req.url).toBe("https://base.example/v1/chat/completions");
    expect(req.headers["authorization"]).toBe("Bearer tok-123");
    const body = JSON.parse(req.body);
    expect(body).toEqual({
      model: "m-1",
      max_tokens: 100,
      stream: true,
      messages: [{ role: "user", content: INPUT.prompt }],
    });
  });

  it("sends no auth header without a token", () => {
    expect(p.buildRequest({ ...INPUT, token: "" }).headers).not.toHaveProperty("authorization");
  });

  it("decodes deltas and [DONE]", () => {
    const out = decode(p, [
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
      "data: [DONE]\n\n",
    ]);
    expect(texts(out)).toBe("Hello");
    expect(count(out, "done")).toBe(1);
    expect(count(out, "dropped")).toBe(0);
  });

  it("drops malformed events and keeps going", () => {
    const out = decode(p, [
      "data: {not json\n\n",
      'data: {"choices":"nope"}\n\n',
      'data: {"choices":[{"delta":{"content":5}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"fine"}}]}\n\n',
    ]);
    expect(texts(out)).toBe("fine");
    expect(count(out, "dropped")).toBe(3);
  });

  it("surfaces error objects", () => {
    expect(decode(p, ['data: {"error":{"message":"rate limited"}}\n\n'])).toEqual([
      { type: "error", message: "rate limited" },
    ]);
  });

  it("yields markup only as literal text", () => {
    const out = decode(p, [
      'data: {"choices":[{"delta":{"content":"<img src=x onerror=alert(1)>"}}]}\n\n',
    ]);
    expect(out).toEqual([{ type: "text", text: "<img src=x onerror=alert(1)>" }]);
  });

  it("handles huge deltas", () => {
    const big = "x".repeat(200_000);
    expect(
      texts(decode(p, [`data: {"choices":[{"delta":{"content":"${big}"}}]}\n\n`])).length,
    ).toBe(200_000);
  });
});
