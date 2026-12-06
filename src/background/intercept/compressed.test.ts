import type { Protocol } from "devtools-protocol";
import { describe, expect, it, vi } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  getHeader,
  serializeResponse,
  utf8Decode,
  utf8Encode,
} from "../../shared/http";
import type { Cdp, CdpTarget } from "../session/cdp";
import { createInterceptEngine } from "./engine";
import type { PausedRecord } from "./types";

type Sent = { target: CdpTarget; method: string; params?: Record<string, unknown> };
type Handler = (t: CdpTarget, p: unknown) => void;

const JSON_BODY = '{"data":{"name":"alpha","n":1}}';
const MB = 1024 * 1024;

/** An intercept engine on a fake CDP that serves one decoded body through takeResponseBodyAsStream. */
async function setup(body: Uint8Array | string[] = utf8Encode(JSON_BODY), refuse = false) {
  const handlers = new Map<string, Set<Handler>>();
  const sent: Sent[] = [];
  const chunks: Uint8Array[] = Array.isArray(body) ? body.map((c) => utf8Encode(c)) : [body];
  let next = 0;
  const cdp = {
    send: (target: CdpTarget, method: string, params?: Record<string, unknown>) => {
      sent.push(params ? { target, method, params } : { target, method });
      if (method === "Fetch.takeResponseBodyAsStream") {
        return refuse ? Promise.reject(new Error("refused")) : Promise.resolve({ stream: "s1" });
      }
      if (method === "IO.read") {
        const chunk = chunks[next++];
        return Promise.resolve({
          base64Encoded: true,
          data: chunk ? bytesToBase64(chunk) : "",
          eof: next >= chunks.length,
        });
      }
      return Promise.resolve({});
    },
    on: (method: string, h: Handler) => {
      const set = handlers.get(method) ?? new Set();
      handlers.set(method, set.add(h));
      return () => set.delete(h);
    },
    onDetach: () => () => undefined,
  } as unknown as Cdp;
  const saved: PausedRecord[][] = [];
  const log = vi.fn();
  const engine = createInterceptEngine({
    cdp,
    tabId: () => 1,
    sessions: () => [{ target: { tabId: 1 }, type: "page" }],
    store: {
      load: () => Promise.resolve([]),
      save: (r: PausedRecord[]) => (saved.push(r), Promise.resolve()),
    },
    collector: {
      markIntercept: vi.fn(),
      pendingResponseExtra: () => undefined,
      initiatorFor: () => undefined,
      onInitiator: () => () => undefined,
    },
    badge: () => undefined,
    log,
    now: () => 1000,
    writeIntervalMs: 0,
  });
  await engine.recover(1);
  await engine.setResponses(true);
  sent.length = 0;
  const pause = (headers: Array<{ name: string; value: string }>, resourceType = "Fetch") => {
    const p: Protocol.Fetch.RequestPausedEvent = {
      requestId: "f1",
      networkId: "n1",
      frameId: "fr",
      resourceType: resourceType as Protocol.Network.ResourceType,
      request: {
        url: "http://localhost/graphql",
        method: "POST",
        headers: { "content-type": "application/json" },
        initialPriority: "High",
        referrerPolicy: "no-referrer",
      },
      responseStatusCode: 200,
      responseStatusText: "OK",
      responseHeaders: headers,
    };
    handlers.get("Fetch.requestPaused")?.forEach((h) => h({ tabId: 1 }, p));
  };
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  const methods = () => sent.map((s) => s.method);
  const fulfil = (): Protocol.Fetch.FulfillRequestRequest => {
    const call = sent.find((s) => s.method === "Fetch.fulfillRequest");
    if (!call?.params) throw new Error("not fulfilled");
    return call.params as unknown as Protocol.Fetch.FulfillRequestRequest;
  };
  return { engine, sent, saved, log, pause, flush, methods, fulfil };
}

const chunkedGzip = [
  { name: "Content-Type", value: "application/json" },
  { name: "Content-Encoding", value: "gzip" },
  { name: "Transfer-Encoding", value: "chunked" },
  { name: "Set-Cookie", value: "a=1" },
  { name: "Set-Cookie", value: "b=2" },
];

describe("a compressed response of unknown decoded size", () => {
  it("is read through a bounded stream, shown decoded and editable", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    expect(h.methods()).toEqual(["Fetch.takeResponseBodyAsStream", "IO.read", "IO.close"]);
    const item = h.engine.queue()[0];
    expect(item?.response?.body).toEqual({ base64: bytesToBase64(utf8Encode(JSON_BODY)) });
    expect(item?.streamTaken).toBe(true);
    expect(item?.readPending).toBeUndefined();
    expect(item?.notes?.join(" ")).toMatch(/Content-Encoding removed/);
  });

  it("forwarded unchanged, it is fulfilled with the decoded bytes and matching framing", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    h.sent.length = 0;
    const r = await h.engine.forward("root:f1:response");
    expect(r.ok).toBe(true);
    expect(h.methods()).toEqual(["Fetch.fulfillRequest"]);
    const params = h.fulfil();
    expect(utf8Decode(base64ToBytes(params.body ?? ""))).toBe(JSON_BODY);
    const headers = params.responseHeaders ?? [];
    expect(getHeader(headers, "Content-Encoding")).toBeUndefined();
    expect(getHeader(headers, "Transfer-Encoding")).toBeUndefined();
    expect(getHeader(headers, "Content-Length")).toBe(String(JSON_BODY.length));
    expect(headers.filter((x) => x.name === "Set-Cookie")).toHaveLength(2);
    expect(h.engine.queue()).toEqual([]);
  });

  it("an edited body is fulfilled with the edit and a Content-Length that matches it", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    h.sent.length = 0;
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    const raw = serializeResponse(item.response).replace("alpha", "beta-edited");
    const r = await h.engine.forward(item.id, raw);
    expect(r.ok).toBe(true);
    expect(h.methods()).toEqual(["Fetch.fulfillRequest"]);
    const params = h.fulfil();
    const edited = JSON_BODY.replace("alpha", "beta-edited");
    expect(utf8Decode(base64ToBytes(params.body ?? ""))).toBe(edited);
    expect(getHeader(params.responseHeaders ?? [], "Content-Length")).toBe(String(edited.length));
    expect(getHeader(params.responseHeaders ?? [], "Content-Encoding")).toBeUndefined();
  });

  it("a status-only edit still fulfils: a taken stream can't be continued", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    h.sent.length = 0;
    const item = h.engine.queue()[0];
    if (!item?.response) throw new Error("no response");
    await h.engine.forward(
      item.id,
      serializeResponse(item.response).replace("200 OK", "201 Created"),
    );
    expect(h.methods()).toEqual(["Fetch.fulfillRequest"]);
    expect(h.fulfil()).toMatchObject({ responseCode: 201 });
    expect(utf8Decode(base64ToBytes(h.fulfil().body ?? ""))).toBe(JSON_BODY);
  });

  it("is persisted as terminate once taken, so a restarted worker fails instead of continuing it", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    expect(h.saved.at(-1)).toEqual([
      { fetchRequestId: "f1", tabId: 1, stage: "response", terminate: true },
    ]);
  });

  it("forward-all and drop still end the pause", async () => {
    const h = await setup();
    h.pause(chunkedGzip);
    await h.flush();
    h.sent.length = 0;
    await h.engine.forwardAll();
    expect(h.methods()).toContain("Fetch.fulfillRequest");
    expect(h.methods()).not.toContain("Fetch.continueResponse");

    const d = await setup();
    d.pause(chunkedGzip);
    await d.flush();
    d.sent.length = 0;
    await d.engine.drop("root:f1:response");
    expect(d.methods()).toEqual(["Fetch.failRequest"]);
  });

  it("when Chrome refuses the stream, the response is continued as before", async () => {
    const h = await setup(utf8Encode(JSON_BODY), true);
    h.pause(chunkedGzip);
    await h.flush();
    const item = h.engine.queue()[0];
    expect(item?.streamTaken).toBeUndefined();
    expect(item?.response?.body?.unavailable).toMatch(/could not be read: .*refused/);
    h.sent.length = 0;
    await h.engine.forward(item?.id ?? "");
    expect(h.methods()).toEqual(["Fetch.continueResponse"]);
  });

  it("event streams keep their special handling: never read, so never taken", async () => {
    const h = await setup();
    h.pause([
      { name: "Content-Type", value: "text/event-stream" },
      { name: "Content-Encoding", value: "gzip" },
    ]);
    await h.flush();
    expect(h.methods()).toEqual([]);
    expect(h.engine.queue()[0]?.response?.body?.unavailable).toMatch(/streaming/);
  });

  describe("over the edit cap", () => {
    it("is marked too large to edit and forwarded unmodified, whole, never continued", async () => {
      const big = new Uint8Array(11 * MB).fill(120);
      const h = await setup(big);
      h.pause(chunkedGzip);
      await h.flush();
      const item = h.engine.queue()[0];
      expect(item?.response?.body?.unavailable).toBe("too large to edit (>10 MB)");
      expect(item?.taken?.length).toBe(11 * MB);
      h.sent.length = 0;
      const r = await h.engine.forward(item?.id ?? "");
      expect(r.ok).toBe(true);
      expect(h.methods()).toEqual(["Fetch.fulfillRequest"]);
      const params = h.fulfil();
      expect(base64ToBytes(params.body ?? "").length).toBe(11 * MB);
      expect(getHeader(params.responseHeaders ?? [], "Content-Length")).toBe(String(11 * MB));
      expect(getHeader(params.responseHeaders ?? [], "Content-Encoding")).toBeUndefined();
    });

    it("lets headers be edited while the oversized body goes out untouched", async () => {
      const h = await setup(new Uint8Array(11 * MB).fill(120));
      h.pause(chunkedGzip);
      await h.flush();
      const item = h.engine.queue()[0];
      if (!item?.response) throw new Error("no response");
      h.sent.length = 0;
      await h.engine.forward(
        item.id,
        serializeResponse(item.response).replace("\r\n\r\n", "\r\nX-Seen: 1\r\n\r\n"),
      );
      const params = h.fulfil();
      expect(getHeader(params.responseHeaders ?? [], "X-Seen")).toBe("1");
      expect(base64ToBytes(params.body ?? "").length).toBe(11 * MB);
    });
  });

  describe("past the hard max", () => {
    it("stops reading, fails the request and leaves the queue: nothing hangs, nothing is truncated", async () => {
      const h = await setup(["x".repeat(17 * MB), "x".repeat(17 * MB), "tail"]);
      h.pause(chunkedGzip);
      await h.flush();
      expect(h.methods().filter((m) => m === "IO.read")).toHaveLength(2);
      expect(h.methods()).toContain("Fetch.failRequest");
      expect(h.methods()).not.toContain("Fetch.fulfillRequest");
      expect(h.methods()).not.toContain("Fetch.continueResponse");
      expect(h.engine.queue()).toEqual([]);
      expect(h.log).toHaveBeenCalled();
    });
  });
});
