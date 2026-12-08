import { describe, expect, it } from "vitest";
import { createSseParser, errorEvent, jsonData } from "./sse";

describe("createSseParser", () => {
  it("splits events across chunk boundaries and CRLF", () => {
    const p = createSseParser();
    expect(p.feed("event: a\r\nda")).toEqual([]);
    expect(p.feed("ta: 1\r\ndata: 2\r\n\r\ndata: 3\n")).toEqual([{ event: "a", data: "1\n2" }]);
    expect(p.end()).toEqual([{ event: "", data: "3" }]);
  });

  it("ignores comments and blank events", () => {
    const p = createSseParser();
    expect(p.feed(": PROCESSING\n\n\n\ndata:x\n\n")).toEqual([{ event: "", data: "x" }]);
  });

  it("handles empty input", () => {
    const p = createSseParser();
    expect(p.feed("")).toEqual([]);
    expect(p.end()).toEqual([]);
  });

  it("keeps an HTML page as data lines only, never as events", () => {
    const p = createSseParser();
    expect([...p.feed("<html><body>502</body></html>\n\n"), ...p.end()]).toEqual([]);
  });
});

describe("size caps", () => {
  it("drops an over-long line arriving in pieces and resumes at the next event", () => {
    const p = createSseParser(10);
    const out = [
      ...p.feed("data: 0123"),
      ...p.feed("456789abcdef"),
      ...p.feed("ghij"),
      ...p.feed("klm\n\ndata: ok\n\n"),
    ];
    expect(out).toEqual([
      { event: "", data: "", oversized: true },
      { event: "", data: "ok" },
    ]);
  });

  it("drops an event whose data lines add up past the cap", () => {
    const p = createSseParser(10);
    expect(p.feed("data: 12345\ndata: 67890\ndata: x\n\ndata: y\n\n")).toEqual([
      { event: "", data: "", oversized: true },
      { event: "", data: "y" },
    ]);
  });

  it("keeps memory bounded on a stream with no line breaks", () => {
    const p = createSseParser(1_000);
    for (let i = 0; i < 100; i++) expect(p.feed("x".repeat(500))).toEqual([]);
    expect(p.end()).toEqual([{ event: "", data: "", oversized: true }]);
  });
});

describe("json helpers", () => {
  it("parses only JSON objects", () => {
    expect(jsonData({ event: "", data: '{"a":1}' })).toEqual({ a: 1 });
    expect(jsonData({ event: "", data: "[1]" })).toBeNull();
    expect(jsonData({ event: "", data: "{bad" })).toBeNull();
  });
  it("reads provider error objects", () => {
    expect(errorEvent({ error: { message: "x" } })).toEqual({ type: "error", message: "x" });
    expect(errorEvent({ error: {} })).toEqual({ type: "error", message: "Provider error" });
    expect(errorEvent({ ok: true })).toBeNull();
  });
});
