import { describe, expect, it } from "vitest";
import type { RepeaterResultDto } from "../../shared/dto";
import {
  MAX_HISTORY_RAW_CHARS,
  MAX_PERSIST_BYTES,
  MAX_PERSIST_HEADERS,
  sanitizePersisted,
  sanitizeResultForStorage,
  type PersistedRepeater,
  type RepeaterTab,
} from "./repeater-schema";

const result = (sentAt: number, extra: Partial<RepeaterResultDto> = {}): RepeaterResultDto => ({
  status: 200,
  statusText: "OK",
  httpVersion: "h2",
  headers: [],
  timings: { sentAt, ms: 1 },
  size: 0,
  warnings: [],
  ...extra,
});

const tab = (id: string, raw: string, history: RepeaterTab["history"] = []): RepeaterTab => ({
  id,
  name: id,
  raw,
  followRedirects: false,
  history,
  cursor: history.length - 1,
});

const size = (p: PersistedRepeater): number => new TextEncoder().encode(JSON.stringify(p)).length;

describe("response header cap", () => {
  it("limits header count and value length", () => {
    const headers = Array.from({ length: MAX_PERSIST_HEADERS + 50 }, (_, i) => ({
      name: `h${i}`,
      value: "v".repeat(20_000),
    }));
    const out = sanitizeResultForStorage(result(1, { headers }));
    expect(out.headers).toHaveLength(MAX_PERSIST_HEADERS);
    expect(out.headers[0]?.value.length).toBeLessThan(20_000);
  });
});

describe("aggregate storage budget", () => {
  it("stays under budget by dropping the oldest history entries first", () => {
    const big = "x".repeat(900_000);
    const tabs = Array.from({ length: 4 }, (_, t) =>
      tab(
        `t${t}`,
        "GET / HTTP/1.1",
        Array.from({ length: 10 }, (_, i) => ({ raw: big, result: result(t * 100 + i) })),
      ),
    );
    const out = sanitizePersisted({ tabs, activeTabId: "t0" }, "w");
    expect(size(out)).toBeLessThanOrEqual(MAX_PERSIST_BYTES);
    const kept = out.tabs.flatMap((t) => t.history.map((h) => h.result.timings.sentAt));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(40);
    // Everything dropped is older than everything kept.
    const dropped = tabs
      .flatMap((t) => t.history.map((h) => h.result.timings.sentAt))
      .filter((s) => !kept.includes(s));
    expect(Math.max(...dropped)).toBeLessThan(Math.min(...kept));
    for (const t of out.tabs) {
      expect(t.cursor).toBe(t.history.length === 0 ? -1 : t.history.length - 1);
    }
  });

  it("shrinks oversized current requests when history alone cannot fit", () => {
    const tabs = Array.from({ length: 5 }, (_, i) => tab(`t${i}`, "x".repeat(4_000_000)));
    const out = sanitizePersisted({ tabs, activeTabId: "t0" }, "w");
    expect(size(out)).toBeLessThanOrEqual(MAX_PERSIST_BYTES);
    expect(out.tabs).toHaveLength(5);
  });

  it.each([
    ["CRLF", "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n".repeat(150_000)],
    ["quotes and backslashes", '{"a":"\\"}'.repeat(500_000)],
    ["non-ASCII", "\u00e9\u4e2d\ud83d\ude00".repeat(700_000)],
  ])("fits %s content in UTF-8 bytes and warns that the draft was cut", (_n, raw) => {
    const tabs = Array.from({ length: 3 }, (_, i) => tab(`t${i}`, raw));
    const out = sanitizePersisted({ tabs, activeTabId: "t0" }, "w");
    expect(size(out)).toBeLessThanOrEqual(MAX_PERSIST_BYTES);
    for (const t of out.tabs) {
      expect(t.warning).toMatch(/shortened/);
      expect(t.raw.length).toBeGreaterThan(0);
      // No dangling half of a surrogate pair at the cut.
      expect(t.raw.charCodeAt(t.raw.length - 1) & 0xfc00).not.toBe(0xd800);
    }
  });

  it("does not warn when nothing was cut", () => {
    const out = sanitizePersisted({ tabs: [tab("a", "GET /")], activeTabId: "a" }, "w");
    expect(out.tabs[0]?.warning).toBeUndefined();
  });

  it("counts the whole stored object, including writer and active id", () => {
    const hist = Array.from({ length: 20 }, (_, i) => ({
      raw: "x".repeat(MAX_HISTORY_RAW_CHARS),
      result: result(i),
    }));
    const tabs = [tab("a", "GET /", hist)];
    const writer = "w".repeat(600_000);
    const out = sanitizePersisted({ tabs, activeTabId: "a" }, writer);
    expect(size(out)).toBeLessThanOrEqual(MAX_PERSIST_BYTES);
    expect(out.tabs[0]?.history.length).toBeLessThan(20);
  });

  it("leaves small state untouched", () => {
    const t = tab("a", "GET / HTTP/1.1", [{ raw: "GET /", result: result(1) }]);
    const out = sanitizePersisted({ tabs: [t], activeTabId: "a" }, "w");
    expect(out.tabs[0]?.history).toHaveLength(1);
  });
});
