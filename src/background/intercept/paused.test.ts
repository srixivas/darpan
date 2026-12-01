import type { Protocol } from "devtools-protocol";
import { describe, expect, it } from "vitest";
import { bytesToBase64 } from "../../shared/http";
import { toPausedItem, toRecord } from "./paused";

function event(request: Partial<Protocol.Network.Request> = {}): Protocol.Fetch.RequestPausedEvent {
  return {
    requestId: "f1",
    networkId: "n1",
    frameId: "fr",
    resourceType: "XHR",
    request: {
      url: "https://example.com/a",
      method: "POST",
      headers: { Accept: "*/*", ":authority": "example.com" },
      initialPriority: "High",
      referrerPolicy: "no-referrer",
      ...request,
    },
  };
}

describe("toPausedItem", () => {
  it("converts headers and a text body", () => {
    const item = toPausedItem({ tabId: 1, sessionId: "S1" }, event({ postData: "hi" }), 5);
    expect(item).toEqual({
      id: "S1:f1",
      stage: "request",
      fetchRequestId: "f1",
      networkId: "n1",
      target: { tabId: 1, sessionId: "S1" },
      resourceType: "XHR",
      pausedAt: 5,
      request: {
        method: "POST",
        url: "https://example.com/a",
        httpVersion: "HTTP/1.1",
        headers: [{ name: "Accept", value: "*/*" }],
        body: { base64: "aGk=" },
      },
    });
  });

  it("keeps binary bodies from postDataEntries", () => {
    const bytes = bytesToBase64(new Uint8Array([0, 255, 1]));
    const item = toPausedItem({ tabId: 1 }, event({ postDataEntries: [{ bytes }] }), 0);
    expect(item.id).toBe("root:f1");
    expect(item.request.body).toEqual({ base64: bytes });
  });

  it("marks an omitted body as unavailable rather than empty", () => {
    const item = toPausedItem({ tabId: 1 }, event({ hasPostData: true }), 0);
    expect(item.request.body).toEqual({ base64: "", unavailable: "not provided by Chrome" });
  });

  it("marks a body with a file-backed entry as unavailable instead of truncating it", () => {
    const bytes = bytesToBase64(new Uint8Array([1, 2]));
    const item = toPausedItem({ tabId: 1 }, event({ postDataEntries: [{ bytes }, {}] }), 0);
    expect(item.request.body).toEqual({
      base64: "",
      unavailable: "part of the body is not provided by Chrome (file upload)",
    });
  });

  it("records only what release needs", () => {
    const root = toPausedItem({ tabId: 1 }, event(), 0);
    expect(toRecord(root, 1)).toEqual({ fetchRequestId: "f1", tabId: 1 });
    const child = toPausedItem({ tabId: 1, sessionId: "S1" }, event(), 0);
    expect(toRecord(child, 1)).toEqual({ fetchRequestId: "f1", sessionId: "S1", tabId: 1 });
    expect(toRecord({ ...child, stage: "response" }, 1)).toEqual({
      fetchRequestId: "f1",
      sessionId: "S1",
      tabId: 1,
      stage: "response",
    });
    expect(toRecord({ ...root, stage: "response", mustTerminate: true }, 1)).toEqual({
      fetchRequestId: "f1",
      tabId: 1,
      stage: "response",
      terminate: true,
    });
  });
});
