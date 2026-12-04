import { describe, expect, it, vi } from "vitest";
import { serializeRequest, serializeResponse } from "../../shared/http";
import { applyPluginTransform } from "../plugins/apply";
import { BoundedSet } from "./bounded-set";
import { createForwarders } from "./forward";
import type { PausedItem } from "./types";

function makeSetup(responsesOn = false) {
  const send = vi.fn(async () => undefined);
  const markIntercept = vi.fn();
  const flags = new BoundedSet<string>(100);
  const forwarders = createForwarders({
    cdp: { send },
    collector: { markIntercept },
    flags,
    responsesOn: () => responsesOn,
    release: async (_item, first, warnings) => {
      if (first) await first();
      return { ok: true, warnings };
    },
  });
  return { send, markIntercept, forwarders };
}

const baseReq: PausedItem = {
  id: "root:r1",
  stage: "request",
  fetchRequestId: "r1",
  networkId: "n1",
  target: { tabId: 1 },
  resourceType: "XHR",
  pausedAt: 1000,
  request: {
    method: "POST",
    url: "https://example.com/api",
    httpVersion: "HTTP/1.1",
    headers: [
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Encoding", value: "gzip" },
    ],
    body: { base64: btoa("orig") },
  },
};

const baseResponse = {
  status: 200,
  statusText: "",
  httpVersion: "HTTP/1.1",
  headers: [
    { name: "Content-Type", value: "text/plain" },
    { name: "Content-Encoding", value: "gzip" },
  ],
  body: { base64: btoa("orig") },
};

const baseRes: PausedItem = {
  ...baseReq,
  id: "root:r1:response",
  stage: "response",
  response: baseResponse,
};

describe("createForwarders with pluginTransform", () => {
  it("preserves plugin request transform when raw is undefined or untouched/reverted", async () => {
    const transformed = applyPluginTransform(baseReq, {
      method: "PUT",
      bodyBase64: btoa("plugin-body"),
    });

    for (const raw of [undefined, serializeRequest(transformed.request)]) {
      const s = makeSetup();
      const out = await s.forwarders.request(transformed, raw);
      expect(out.ok).toBe(true);
      expect(s.send).toHaveBeenCalledWith(transformed.target, "Fetch.continueRequest", {
        requestId: "r1",
        method: "PUT",
        headers: [{ name: "Content-Type", value: "text/plain" }],
        postData: btoa("plugin-body"),
      });
      expect(s.markIntercept).toHaveBeenCalledWith("n1", { edited: true });
    }
  });

  it("merges UI header edit with un-overridden plugin request fields", async () => {
    const transformed = applyPluginTransform(baseReq, {
      method: "PUT",
      bodyBase64: btoa("plugin-body"),
    });
    const raw = serializeRequest({
      ...transformed.request,
      headers: [...transformed.request.headers, { name: "X-User", value: "1" }],
    });
    const s = makeSetup();
    const out = await s.forwarders.request(transformed, raw);
    expect(out.ok).toBe(true);
    expect(s.send).toHaveBeenCalledWith(transformed.target, "Fetch.continueRequest", {
      requestId: "r1",
      method: "PUT",
      headers: [
        { name: "Content-Type", value: "text/plain" },
        { name: "X-User", value: "1" },
      ],
      postData: btoa("plugin-body"),
    });
  });

  it("uses phraseFor and preserves plugin response transform when raw is untouched", async () => {
    const transformed = applyPluginTransform(baseRes, {
      bodyBase64: btoa("new-body"),
    });
    const shownRaw = transformed.response ? serializeResponse(transformed.response) : "";

    for (const raw of [undefined, shownRaw]) {
      const s = makeSetup();
      const out = await s.forwarders.response(transformed, raw);
      expect(out.ok).toBe(true);
      expect(s.send).toHaveBeenCalledWith(transformed.target, "Fetch.fulfillRequest", {
        requestId: "r1",
        responseCode: 200,
        responseHeaders: [
          { name: "Content-Type", value: "text/plain" },
          { name: "Content-Length", value: "8" },
        ],
        body: btoa("new-body"),
      });
      expect(s.markIntercept).toHaveBeenCalledWith("n1", { responseEdited: true });
    }
  });

  it("sends Unknown phrase for non-standard status with empty statusText", async () => {
    const item = applyPluginTransform(
      { ...baseRes, response: { ...baseResponse, status: 499, statusText: "" } },
      { headers: [{ name: "X-Test", value: "1" }] },
    );
    const s = makeSetup();
    await s.forwarders.response(item);
    expect(s.send).toHaveBeenCalledWith(item.target, "Fetch.continueResponse", {
      requestId: "r1",
      responseCode: 499,
      responsePhrase: "Unknown",
      responseHeaders: [
        { name: "X-Test", value: "1" },
        { name: "Content-Encoding", value: "gzip" },
      ],
    });
  });

  it("keeps the original framing on a headers-only response edit and drops hop-by-hop headers", async () => {
    const item = applyPluginTransform(
      {
        ...baseRes,
        response: {
          ...baseResponse,
          headers: [
            { name: "Content-Encoding", value: "gzip" },
            { name: "Content-Length", value: "4" },
          ],
        },
      },
      {
        headers: [
          { name: "Content-Length", value: "999" },
          { name: "Content-Encoding", value: "br" },
          { name: "Transfer-Encoding", value: "chunked" },
          { name: "Connection", value: "close" },
          { name: "X-Test", value: "1" },
        ],
      },
    );
    const s = makeSetup();
    await s.forwarders.response(item);
    expect(s.send).toHaveBeenCalledWith(
      item.target,
      "Fetch.continueResponse",
      expect.objectContaining({
        responseHeaders: [
          { name: "X-Test", value: "1" },
          { name: "Content-Encoding", value: "gzip" },
          { name: "Content-Length", value: "4" },
        ],
      }),
    );
  });

  it("ignores plugin response transform on a 3xx redirect item", async () => {
    const redirectItem = applyPluginTransform(
      {
        ...baseRes,
        redirect: true,
        response: { ...baseResponse, status: 302, statusText: "Found" },
      },
      { headers: [{ name: "X-Test", value: "1" }] },
    );
    const s = makeSetup();
    const out = await s.forwarders.response(redirectItem);
    expect(out.ok).toBe(true);
    expect(s.send).not.toHaveBeenCalled();
  });
});
