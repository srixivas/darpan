import { describe, expect, it, vi } from "vitest";
import type { Cdp } from "../session/cdp";
import { responseEvent } from "./fixtures";
import { loadResponseBody, toResponseItem } from "./response";

const cdpReturning = (r: () => Promise<unknown>) => ({ send: vi.fn(() => r()) }) as unknown as Cdp;

describe("toResponseItem", () => {
  it("builds a response-stage item whose body is still loading", () => {
    const item = toResponseItem({ tabId: 1, sessionId: "F" }, responseEvent(), 7);
    expect(item).toMatchObject({
      id: "F:f1:response",
      stage: "response",
      fetchRequestId: "f1",
      networkId: "n1",
      pausedAt: 7,
      request: { method: "GET", url: "https://example.com/api" },
      response: {
        status: 200,
        statusText: "OK",
        headers: [{ name: "Content-Type", value: "application/json" }],
        body: { base64: "", unavailable: "loading" },
      },
    });
    expect(item.redirect).toBeUndefined();
    expect(item.notes?.[0]).toMatch(/Set-Cookie/);
  });

  it("flags a 3xx redirect and skips its body", () => {
    const item = toResponseItem(
      { tabId: 1 },
      responseEvent({
        responseStatusCode: 302,
        responseHeaders: [{ name: "Location", value: "/next" }],
      }),
      0,
    );
    expect(item.redirect).toBe(true);
    expect(item.response?.body).toBeUndefined();
    expect(item.notes?.some((n) => /redirect/i.test(n))).toBe(true);
  });

  it("treats a missing status text and headers as empty", () => {
    const e = responseEvent();
    delete e.responseStatusText;
    delete e.responseHeaders;
    const item = toResponseItem({ tabId: 1 }, e, 0);
    expect(item.response).toMatchObject({ statusText: "", headers: [] });
  });
});

describe("loadResponseBody", () => {
  const item = toResponseItem({ tabId: 1 }, responseEvent(), 0);

  it("keeps base64 bodies and encodes text bodies", async () => {
    const b = cdpReturning(() => Promise.resolve({ body: "AAH/", base64Encoded: true }));
    expect(await loadResponseBody(b, item)).toEqual({ base64: "AAH/" });
    const t = cdpReturning(() => Promise.resolve({ body: "hi", base64Encoded: false }));
    expect(await loadResponseBody(t, item)).toEqual({ base64: "aGk=" });
    expect(vi.mocked(t.send)).toHaveBeenCalledWith({ tabId: 1 }, "Fetch.getResponseBody", {
      requestId: "f1",
    });
  });

  it("marks an oversized body unavailable", async () => {
    const b = cdpReturning(() => Promise.resolve({ body: "AAAAAAAA", base64Encoded: true }));
    expect(await loadResponseBody(b, item, 4)).toEqual({
      base64: "",
      unavailable: "too large to edit (6 bytes)",
    });
  });

  it("marks an unreadable body unavailable", async () => {
    const b = cdpReturning(() => Promise.reject(new Error("nope")));
    expect(await loadResponseBody(b, item)).toEqual({
      base64: "",
      unavailable: "could not be read: nope",
    });
  });
});
