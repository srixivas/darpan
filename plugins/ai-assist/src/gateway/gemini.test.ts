import { describe, expect, it } from "vitest";
import { gemini } from "./gemini";
import { INPUT, count, decode, texts } from "./test-helpers";

describe("gemini adapter", () => {
  it("is a cloud provider with one origin", () => {
    expect(gemini.group).toBe("cloud");
    expect(gemini.originsFor(gemini.base)).toEqual(["https://generativelanguage.googleapis.com/*"]);
  });
  it("streams with the key in a header, never the URL", () => {
    const req = gemini.buildRequest({ ...INPUT, base: gemini.base, model: "gemini-x:1" });
    expect(req.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-x%3A1:streamGenerateContent?alt=sse",
    );
    expect(req.headers["x-goog-api-key"]).toBe("tok-123");
    expect(req.url + req.body).not.toContain("tok-123");
    expect(JSON.parse(req.body).generationConfig.maxOutputTokens).toBe(100);
  });
  it("decodes candidate parts and drops malformed events", () => {
    const out = decode(gemini, [
      'data: {"candidates":[{"content":{"parts":[{"text":"A"},{"text":"B"}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"C"}]},"finishReason":"STOP"}]}\n\n',
      'data: {"candidates":"x"}\n\n',
    ]);
    expect(texts(out)).toBe("ABC");
    expect(count(out, "dropped")).toBe(1);
  });
});
