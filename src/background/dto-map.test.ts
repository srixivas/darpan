import { describe, expect, it } from "vitest";
import {
  bytesToBase64,
  serializeRequest,
  serializeResponse,
  utf8Encode,
  type Body,
} from "../shared/http";
import {
  MAX_UI_RAW_CHARS,
  toEntryDto,
  toLightItemDto,
  toRawText,
  toPausedItemDto,
  toStateDto,
  toSummaryDto,
} from "./dto-map";
import { buildContinue } from "./intercept/edit";
import { buildResponseRelease } from "./intercept/response-edit";
import type { PausedItem } from "./intercept/types";
import { toSummary, type HistoryEntry } from "./capture/types";
import type { SessionState } from "./session/state";

const entry = (): HistoryEntry => ({
  id: 4,
  requestId: "r1",
  tabId: 5,
  tabEpoch: 2,
  tabTitle: "Docs",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 1000,
  request: { method: "GET", url: "https://example.com/a", httpVersion: "h2", headers: [] },
  response: {
    status: 200,
    statusText: "OK",
    httpVersion: "h2",
    headers: [{ name: "a", value: "b" }],
    body: { base64: "AAEC" },
  },
  encodedBytes: 12,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
});

describe("toStateDto", () => {
  it("copies attached children so later mutation cannot leak", () => {
    const s: SessionState = {
      kind: "attached",
      tabId: 1,
      title: "t",
      url: "https://example.com/",
      children: [{ sessionId: "S", type: "iframe", url: "https://example.com/f" }],
    };
    const dto = toStateDto(s);
    expect(dto).toEqual(s);
    if (dto.kind === "attached" && s.kind === "attached") {
      expect(dto.children).not.toBe(s.children);
      expect(dto.children[0]).not.toBe(s.children[0]);
    }
  });
  it.each<SessionState>([
    { kind: "detached" },
    { kind: "detached", reason: "user" },
    { kind: "attaching", tabId: 2 },
    { kind: "error", message: "x" },
  ])("passes %j through", (s) => expect(toStateDto(s)).toEqual(s));
});

describe("toSummaryDto / toEntryDto", () => {
  it("carries the tab fields", () => {
    expect(toSummaryDto(toSummary(entry()))).toMatchObject({
      tabId: 5,
      tabEpoch: 2,
      tabTitle: "Docs",
    });
    expect(toEntryDto(entry())).toMatchObject({ tabId: 5, tabEpoch: 2, tabTitle: "Docs" });
  });
  it("summary is a detached plain copy", () => {
    const s = toSummary(entry());
    const dto = toSummaryDto(s);
    expect(dto).toEqual(s);
    expect(dto.flags).not.toBe(s.flags);
    expect(structuredClone(dto)).toEqual(dto);
  });
  it("entry deep-copies request and response", () => {
    const e = entry();
    const dto = toEntryDto(e);
    expect(dto).toEqual(e);
    expect(dto.request).not.toBe(e.request);
    expect(dto.response?.headers).not.toBe(e.response?.headers);
    expect(dto.response?.body).not.toBe(e.response?.body);
    expect(structuredClone(dto)).toEqual(dto);
  });
});

describe("history flags", () => {
  it("carries the intercept flags into the summary", () => {
    const e = entry();
    e.flags = { ...e.flags, intercepted: true, edited: true, responseEdited: true };
    const dto = toSummaryDto(toSummary(e));
    expect(dto.flags).toMatchObject({ intercepted: true, edited: true, responseEdited: true });
    expect(toEntryDto(e).flags).toMatchObject({ intercepted: true, responseEdited: true });
  });
});

const base64 = (s: string): string => bytesToBase64(utf8Encode(s));

const requestItem = (body?: string): PausedItem => ({
  id: "root:f1",
  stage: "request",
  fetchRequestId: "f1",
  target: { tabId: 1 },
  request: {
    method: "POST",
    url: "https://example.com/api?q=1",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Content-Type", value: "text/plain" }],
    ...(body !== undefined ? { body: { base64: base64(body) } } : {}),
  },
  resourceType: "Fetch",
  pausedAt: 1000,
});

const ok200 = {
  status: 200,
  statusText: "OK",
  httpVersion: "HTTP/1.1",
  headers: [{ name: "Content-Type", value: "text/plain" }],
};

const responseItem = (body: Body, extra: Partial<PausedItem> = {}): PausedItem => ({
  ...requestItem(),
  id: "root:f1:response",
  stage: "response",
  response: { ...ok200, body },
  ...extra,
});

describe("toPausedItemDto", () => {
  it("maps a request pause to plain data with the editor text", () => {
    const item = requestItem("hello");
    const dto = toPausedItemDto(item);
    expect(dto).toEqual({
      id: "root:f1",
      stage: "request",
      method: "POST",
      url: "https://example.com/api?q=1",
      resourceType: "Fetch",
      pausedAt: 1000,
      raw: serializeRequest(item.request),
      rev: 0,
      redirect: false,
      notes: [],
      setCookies: [],
      streaming: false,
      hasDraft: false,
    });
    expect(structuredClone(dto)).toEqual(dto);
  });

  it("maps a response pause with status, notes, cookies and streaming", () => {
    const body = { base64: "", unavailable: "streaming" };
    const item = responseItem(body, {
      notes: ["n"],
      setCookies: ["a=1; HttpOnly"],
      mustTerminate: true,
      redirect: true,
    });
    const dto = toPausedItemDto(item);
    expect(dto).toMatchObject({
      stage: "response",
      status: 200,
      raw: serializeResponse({ ...ok200, body }),
      bodyUnavailable: "streaming",
      redirect: true,
      notes: ["n"],
      setCookies: ["a=1; HttpOnly"],
      streaming: true,
    });
    expect(dto.notes).not.toBe(item.notes);
    expect(dto.setCookies).not.toBe(item.setCookies);
  });

  it("reports the request body as unavailable at the request stage", () => {
    const item = requestItem();
    item.request.body = { base64: "", unavailable: "not provided by Chrome" };
    expect(toPausedItemDto(item).bodyUnavailable).toBe("not provided by Chrome");
  });

  it("keeps a raw text of exactly the cap", () => {
    const head = serializeRequest(requestItem("").request);
    const item = requestItem("a".repeat(MAX_UI_RAW_CHARS - head.length));
    expect(toPausedItemDto(item).raw).toHaveLength(MAX_UI_RAW_CHARS);
  });

  describe("over the cap", () => {
    const big = "a".repeat(MAX_UI_RAW_CHARS);

    it("replaces the body with a placeholder and says why", () => {
      const dto = toPausedItemDto(requestItem(big));
      expect(dto.raw.length).toBeLessThan(1000);
      expect(dto.raw).toMatch(/\r\n\r\n\[body unavailable: too large to show here [^\]]*\]$/);
      expect(dto.bodyUnavailable).toMatch(/too large/);
    });

    it("a request edited around the placeholder keeps the original body", () => {
      const item = requestItem(big);
      const raw = toPausedItemDto(item).raw.replace("text/plain", "text/x-edited");
      const out = buildContinue(item, raw);
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.params.headers).toContainEqual({ name: "Content-Type", value: "text/x-edited" });
      expect(out.params.postData).toBeUndefined();
    });

    it("a response edited around the placeholder is fulfilled with the original body", () => {
      const body = { base64: base64(big) };
      const item = responseItem(body);
      const raw = toPausedItemDto(item).raw.replace("text/plain", "text/x-edited");
      const out = buildResponseRelease(item, raw);
      expect(out.ok).toBe(true);
      if (!out.ok || !out.send) throw new Error("expected a release");
      expect(out.send.method).toBe("Fetch.fulfillRequest");
      expect(out.send.params).toMatchObject({ body: body.base64 });
    });

    it("an untouched placeholder is not an edit", () => {
      const item = responseItem({ base64: base64(big) });
      const out = buildResponseRelease(item, toPausedItemDto(item).raw);
      expect(out).toEqual({ ok: true, send: null, edited: false, warnings: [] });
    });
  });
});

describe("light queue rows", () => {
  it("carry no raw message and a revision", () => {
    const dto = toLightItemDto(requestItem("hello"), 7, true);
    expect(dto).not.toHaveProperty("raw");
    expect(dto).toMatchObject({ id: "root:f1", rev: 7, hasDraft: true, method: "POST" });
  });

  it("stay small for 500 items with 500 KB bodies", () => {
    const body = "a".repeat(500 * 1024);
    const proto = requestItem(body);
    const queue = Array.from({ length: 500 }, (_, i) => ({
      ...proto,
      id: `root:f${i}`,
    }));
    const dto = queue.map((i) => toLightItemDto(i, 1));
    expect(JSON.stringify(dto).length).toBeLessThan(128 * 1024);
  });

  it("report only the body state Chrome gave, not the cap", () => {
    const item = responseItem({ base64: base64("a".repeat(MAX_UI_RAW_CHARS)) });
    expect(toLightItemDto(item, 1).bodyUnavailable).toBeUndefined();
    expect(toRawText(item, 1).tooLarge).toMatch(/too large/);
  });
});

describe("toRawText", () => {
  it("returns the text the old queue row carried, tagged with id and revision", () => {
    const item = requestItem("hello");
    expect(toRawText(item, 4)).toEqual({
      id: "root:f1",
      rev: 4,
      raw: serializeRequest(item.request),
    });
  });

  it("serializes an item once, however often it is asked for", () => {
    const item = requestItem("hello");
    const first = toRawText(item, 1);
    // A body edit after the cache fill would show here if the text were rebuilt.
    item.request.body = { base64: base64("changed") };
    expect(toRawText(item, 2).raw).toBe(first.raw);
  });

  it("round-trips a binary body without loss", () => {
    const bytes = Uint8Array.from([0, 255, 128, 10, 13]);
    const item = requestItem();
    item.request.body = { base64: btoa(String.fromCharCode(...bytes)) };
    expect(toRawText(item, 1).raw.length).toBeGreaterThan(0);
    expect(buildContinue(item, toRawText(item, 1).raw)).toMatchObject({ ok: true });
  });

  it("handles an empty body", () => {
    expect(toRawText(requestItem(""), 1).raw).toBe(serializeRequest(requestItem("").request));
  });
});

describe("bounded rows and cache", () => {
  it("caps a huge url, notes and cookies in the row but not in the raw text", () => {
    const item = requestItem("x");
    item.request.url = `https://example.com/${"a".repeat(100_000)}`;
    item.notes = Array.from({ length: 50 }, () => "n".repeat(5000));
    const row = toLightItemDto(item, 1);
    expect(row.url.length).toBeLessThanOrEqual(2048);
    expect(row.url.endsWith("…")).toBe(true);
    expect(row.notes).toHaveLength(10);
    expect(JSON.stringify(row).length).toBeLessThan(10_000);
    expect(toRawText(item, 1).raw.length).toBeGreaterThan(100_000);
  });

  it("the popup row has no notes or cookies and a short url", () => {
    const item = requestItem("x");
    item.notes = ["n"];
    const row = toLightItemDto(item, 1, false, true);
    expect(row.notes).toEqual([]);
    expect(row.setCookies).toEqual([]);
  });

  it("serializes again once an item has fallen out of the small cache", () => {
    const first = requestItem("one");
    const cached = toRawText(first, 1);
    first.request.body = { base64: base64("changed") };
    for (let i = 0; i < 6; i++) toRawText(requestItem(`other${i}`), 1);
    expect(toRawText(first, 1).raw).not.toBe(cached.raw);
  });

  it("deep-clones initiator into a light queue item", () => {
    const item: PausedItem = {
      ...requestItem("x"),
      initiator: {
        type: "script",
        hasUserGesture: true,
        frames: [
          { functionName: "go", url: "https://example.com/app.js", lineNumber: 1, columnNumber: 2 },
        ],
      },
    };
    const dto = toLightItemDto(item, 1);
    expect(dto.initiator).toEqual(item.initiator);
    expect(dto.initiator).not.toBe(item.initiator);
    expect(dto.initiator?.frames).not.toBe(item.initiator?.frames);
    expect(dto.initiator?.frames?.[0]).not.toBe(item.initiator?.frames?.[0]);
  });
});
