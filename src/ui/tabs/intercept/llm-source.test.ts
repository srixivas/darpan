import { describe, expect, it } from "vitest";
import { llmSourceFromRaw } from "./llm-source";

describe("llmSourceFromRaw", () => {
  it("builds one exchange from the raw request", () => {
    const src = llmSourceFromRaw("GET /a HTTP/1.1\r\nHost: example.com\r\n\r\n", "https");
    expect(src.ok).toBe(true);
    if (!src.ok) return;
    expect(src.exchanges).toHaveLength(1);
    expect(src.exchanges[0]?.request.url).toBe("https://example.com/a");
    expect(src.exchanges[0]?.response).toBeUndefined();
  });

  it("adds the response and timing", () => {
    const value = { status: 200, statusText: "OK", httpVersion: "HTTP/1.1", headers: [] };
    const src = llmSourceFromRaw("GET /a HTTP/1.1\r\nHost: example.com\r\n\r\n", "https", {
      value,
      durationMs: 12,
    });
    expect(src.ok && src.exchanges[0]?.durationMs).toBe(12);
    expect(src.ok && src.exchanges[0]?.response?.status).toBe(200);
  });

  it("reports an unparseable request instead of emitting it", () => {
    expect(llmSourceFromRaw("", "https").ok).toBe(false);
  });
});
