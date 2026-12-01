import { describe, expect, it } from "vitest";
import { toEntryDto, toStateDto, toSummaryDto } from "./dto-map";
import { toSummary, type HistoryEntry } from "./capture/types";
import type { SessionState } from "./session/state";

const entry = (): HistoryEntry => ({
  id: 4,
  requestId: "r1",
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
