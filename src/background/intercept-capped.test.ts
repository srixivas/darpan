import type { Protocol } from "devtools-protocol";
import { describe, expect, it } from "vitest";
import { bytesToBase64, utf8Encode } from "../shared/http";
import { MAX_UI_RAW_CHARS, toPausedItemDto } from "./dto-map";
import { createInterceptEngine } from "./intercept/engine";
import type { Cdp, CdpTarget } from "./session/cdp";

// The UI only ever sees the capped raw text; forwarding it must still send the original body.

type Sent = { method: string; params?: Record<string, unknown> };
const BIG = "a".repeat(MAX_UI_RAW_CHARS + 1024);
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function harness() {
  const handlers = new Map<string, (t: CdpTarget, p: unknown) => void>();
  const sent: Sent[] = [];
  const cdp = {
    send: (_t: CdpTarget, method: string, params?: Record<string, unknown>) => {
      sent.push(params ? { method, params } : { method });
      const read = method === "Fetch.getResponseBody";
      return Promise.resolve(read ? { body: BIG, base64Encoded: false } : {});
    },
    on: (method: string, h: (t: CdpTarget, p: unknown) => void) => {
      handlers.set(method, h);
      return () => undefined;
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const engine = createInterceptEngine({
    cdp,
    tabId: () => 1,
    sessions: () => [{ target: { tabId: 1 }, type: "page" }],
    store: { load: () => Promise.resolve([]), save: () => Promise.resolve() },
    collector: {
      markIntercept: () => undefined,
      pendingResponseExtra: () => undefined,
      initiatorFor: () => undefined,
      onInitiator: () => () => undefined,
    },
    badge: () => undefined,
    now: () => 1,
    writeIntervalMs: 0,
    log: () => undefined,
  });
  const pause = (o: Partial<Protocol.Fetch.RequestPausedEvent>, postData?: string) =>
    handlers.get("Fetch.requestPaused")?.({ tabId: 1 }, {
      requestId: "f1",
      networkId: "n1",
      frameId: "fr",
      resourceType: "Fetch",
      request: {
        url: "https://example.com/api",
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        initialPriority: "High",
        referrerPolicy: "no-referrer",
        ...(postData !== undefined && { postData, hasPostData: true }),
      },
      ...o,
    } satisfies Protocol.Fetch.RequestPausedEvent);
  const cappedRaw = (): { id: string; raw: string } => {
    const item = engine.queue()[0];
    if (!item) throw new Error("nothing paused");
    const dto = toPausedItemDto(item);
    expect(dto.raw.length).toBeLessThan(MAX_UI_RAW_CHARS);
    expect(dto.raw).toMatch(/\[body unavailable: too large to show here/);
    return { id: dto.id, raw: dto.raw };
  };
  const release = () => sent.filter((s) => s.method !== "Fetch.getResponseBody").at(-1);
  return { engine, sent, pause, cappedRaw, release, clear: () => (sent.length = 0) };
}

describe("forwarding a capped raw text", () => {
  it("a request edited around the placeholder keeps its original body", async () => {
    const h = harness();
    await h.engine.setEnabled(true);
    h.pause({}, BIG);
    h.clear();
    const { id, raw } = h.cappedRaw();
    const result = await h.engine.forward(id, raw.replace("text/plain", "text/x-edited"));
    expect(result.ok).toBe(true);
    const sent = h.release();
    expect(sent?.method).toBe("Fetch.continueRequest");
    expect(sent?.params).toHaveProperty("headers");
    expect(sent?.params).not.toHaveProperty("postData");
  });

  it("an untouched request placeholder continues the request without a body edit", async () => {
    const h = harness();
    await h.engine.setEnabled(true);
    h.pause({}, BIG);
    h.clear();
    const { id, raw } = h.cappedRaw();
    expect((await h.engine.forward(id, raw)).ok).toBe(true);
    const sent = h.release();
    expect(sent?.method).toBe("Fetch.continueRequest");
    expect(sent?.params).not.toHaveProperty("postData");
  });

  it("an untouched response placeholder continues the response", async () => {
    const h = harness();
    await h.engine.setResponses(true);
    h.pause({ responseStatusCode: 200, responseHeaders: [{ name: "X", value: "1" }] });
    await flush();
    h.clear();
    const { id, raw } = h.cappedRaw();
    expect((await h.engine.forward(id, raw)).ok).toBe(true);
    expect(h.release()).toEqual({ method: "Fetch.continueResponse", params: { requestId: "f1" } });
  });

  it("a response edited around the placeholder is fulfilled with the original body", async () => {
    const h = harness();
    await h.engine.setResponses(true);
    h.pause({ responseStatusCode: 200, responseHeaders: [{ name: "X", value: "1" }] });
    await flush();
    h.clear();
    const { id, raw } = h.cappedRaw();
    expect((await h.engine.forward(id, raw.replace("X: 1", "X: 2"))).ok).toBe(true);
    const sent = h.release();
    expect(sent?.method).toBe("Fetch.fulfillRequest");
    expect(sent?.params?.["body"]).toBe(bytesToBase64(utf8Encode(BIG)));
  });
});
