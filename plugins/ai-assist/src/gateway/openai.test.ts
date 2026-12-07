import { describe, expect, it } from "vitest";
import { openai } from "./openai";
import { INPUT, decode, texts } from "./test-helpers";

describe("openai adapter", () => {
  it("is a cloud provider with one origin", () => {
    expect(openai.group).toBe("cloud");
    expect(openai.originsFor(openai.base)).toEqual(["https://api.openai.com/*"]);
    expect(openai.thirdParty).toBe(false);
    expect(openai.tokenOptional).toBe(false);
  });
  it("uses the chat completions endpoint and max_completion_tokens", () => {
    const req = openai.buildRequest({ ...INPUT, base: openai.base });
    expect(req.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(req.headers["authorization"]).toBe("Bearer tok-123");
    expect(JSON.parse(req.body).max_completion_tokens).toBe(100);
    expect(req.url + req.body).not.toContain("tok-123");
  });
  it("parses its stream", () => {
    expect(texts(decode(openai, ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n']))).toBe(
      "ok",
    );
  });
});
