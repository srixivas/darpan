import { describe, expect, it } from "vitest";
import type { PausedItem } from "../intercept/types";
import { applyPluginTransform, toPauseTransformInput } from "./apply";

const baseRequestItem: PausedItem = {
  id: "root:req-1",
  stage: "request",
  fetchRequestId: "req-1",
  target: { tabId: 1 },
  resourceType: "XHR",
  pausedAt: 1000,
  request: {
    method: "POST",
    url: "https://example.com/submit",
    httpVersion: "HTTP/1.1",
    headers: [
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Length", value: "3" },
    ],
    body: { base64: btoa("abc") },
  },
};

const baseResponseItem: PausedItem = {
  ...baseRequestItem,
  id: "root:req-1:response",
  stage: "response",
  response: {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Encoding", value: "gzip" },
      { name: "Content-Length", value: "3" },
    ],
    body: { base64: btoa("abc") },
  },
};

describe("applyPluginTransform", () => {
  it("builds PauseTransformInput for request and response stages", () => {
    expect(toPauseTransformInput(baseRequestItem)).toEqual({
      id: "root:req-1",
      stage: "request",
      url: "https://example.com/submit",
      method: "POST",
      resourceType: "XHR",
      headers: baseRequestItem.request.headers,
      bodyBase64: btoa("abc"),
    });
    expect(toPauseTransformInput(baseResponseItem)).toEqual({
      id: "root:req-1:response",
      stage: "response",
      url: "https://example.com/submit",
      method: "POST",
      resourceType: "XHR",
      headers: baseResponseItem.response?.headers,
      status: 200,
      statusText: "OK",
      bodyBase64: btoa("abc"),
    });
  });

  it("updates request fields and recomputes Content-Length when body is edited", () => {
    const next = applyPluginTransform(baseRequestItem, {
      method: "PUT",
      url: "https://example.com/v2",
      bodyBase64: btoa("hello!"),
    });
    expect(next.request.method).toBe("PUT");
    expect(next.request.url).toBe("https://example.com/v2");
    expect(next.request.body).toEqual({ base64: btoa("hello!") });
    expect(next.request.headers).toEqual([
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Length", value: "6" },
    ]);
  });

  it("strips Content-Encoding and recomputes Content-Length on response body edit", () => {
    const next = applyPluginTransform(baseResponseItem, {
      bodyBase64: btoa("updated-body"),
    });
    expect(next.response?.body).toEqual({ base64: btoa("updated-body") });
    expect(next.response?.headers).toEqual([
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Length", value: "12" },
    ]);
  });

  it("strips Content-Encoding and Transfer-Encoding and adds Content-Length on request body edit even when Content-Length was absent", () => {
    const item: PausedItem = {
      ...baseRequestItem,
      request: {
        ...baseRequestItem.request,
        headers: [
          { name: "Content-Type", value: "text/plain" },
          { name: "Content-Encoding", value: "gzip" },
          { name: "Transfer-Encoding", value: "chunked" },
        ],
      },
    };
    const next = applyPluginTransform(item, { bodyBase64: btoa("hello") });
    expect(next.request.headers).toEqual([
      { name: "Content-Type", value: "text/plain" },
      { name: "Content-Length", value: "5" },
    ]);
  });

  it("deep-copies headers in toPauseTransformInput so plugin mutation cannot corrupt item", () => {
    const reqInput = toPauseTransformInput(baseRequestItem);
    const reqH = reqInput.headers[0];
    if (reqH) reqH.value = "mutated";
    expect(baseRequestItem.request.headers[0]?.value).toBe("text/plain");

    const resInput = toPauseTransformInput(baseResponseItem);
    const resH = resInput.headers[0];
    if (resH) resH.value = "mutated";
    expect(baseResponseItem.response?.headers[0]?.value).toBe("text/plain");
  });

  it("restores framing headers on a headers-only request edit", () => {
    const out = applyPluginTransform(baseRequestItem, {
      headers: [
        { name: "Content-Length", value: "99" },
        { name: "Transfer-Encoding", value: "chunked" },
        { name: "Upgrade", value: "h2c" },
        { name: "X-A", value: "1" },
      ],
    });
    expect(out.request.headers).toEqual([
      { name: "X-A", value: "1" },
      { name: "Content-Length", value: "3" },
    ]);
  });

  it("drops hop-by-hop headers when the body is replaced", () => {
    const out = applyPluginTransform(baseResponseItem, {
      headers: [{ name: "Keep-Alive", value: "timeout=5" }],
      bodyBase64: btoa("hello"),
    });
    expect(out.response?.headers).toEqual([{ name: "Content-Length", value: "5" }]);
  });
});
