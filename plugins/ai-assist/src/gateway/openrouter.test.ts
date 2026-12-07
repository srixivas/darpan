import { describe, expect, it } from "vitest";
import { openrouter } from "./openrouter";
import { INPUT, count, decode, texts } from "./test-helpers";

describe("openrouter adapter", () => {
  it("is a third-party router with one origin", () => {
    expect(openrouter.group).toBe("router");
    expect(openrouter.thirdParty).toBe(true);
    expect(openrouter.originsFor(openrouter.base)).toEqual(["https://openrouter.ai/*"]);
  });
  it("uses its API path, bearer auth and max_tokens", () => {
    const req = openrouter.buildRequest({ ...INPUT, base: openrouter.base });
    expect(req.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(req.headers["authorization"]).toBe("Bearer tok-123");
    expect(JSON.parse(req.body).max_tokens).toBe(100);
  });
  it("skips its keep-alive comments and drops malformed events", () => {
    const out = decode(openrouter, [
      ": OPENROUTER PROCESSING\n\n",
      'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
      "data: nope\n\n",
    ]);
    expect(texts(out)).toBe("ok");
    expect(count(out, "dropped")).toBe(1);
  });
});
