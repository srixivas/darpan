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
