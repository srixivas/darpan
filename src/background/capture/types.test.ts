import { expect, it } from "vitest";
import { toSummary, type HistoryEntry } from "./types";

it("toSummary flattens request/response fields", () => {
  const e: HistoryEntry = {
    id: 1,
    requestId: "r",
    contextType: "page",
    resourceType: "Fetch",
    startedAt: 0,
    encodedBytes: 9,
    request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
    response: { status: 204, statusText: "", httpVersion: "HTTP/2", headers: [] },
    state: "complete",
    flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  };
  const s = toSummary(e);
  expect(s).toMatchObject({
    method: "GET",
    url: "https://example.com/",
    status: 204,
    responseBytes: 9,
  });
  expect(s).not.toHaveProperty("request");
  expect(s).not.toHaveProperty("response");
});

const base: HistoryEntry = {
  id: 1,
  requestId: "r",
  contextType: "page",
  resourceType: "Fetch",
  startedAt: 0,
  request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
};

it("toSummary reports body and cookie presence without carrying them", () => {
  expect(toSummary(base)).toMatchObject({ hasBody: false, hasCookie: false });
  const req = {
    ...base,
    request: {
      ...base.request,
      headers: [{ name: "Cookie", value: "a=b" }],
      body: { base64: "eA==" },
    },
  };
  expect(toSummary(req)).toMatchObject({ hasBody: true, hasCookie: true });
  const res = {
    ...base,
    response: {
      status: 200,
      statusText: "",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "set-cookie", value: "a=b" }],
      body: { base64: "", unavailable: "streaming" },
    },
  };
  expect(toSummary(res)).toMatchObject({ hasBody: true, hasCookie: true });
  const empty = { ...base, request: { ...base.request, body: { base64: "" } } };
  expect(toSummary(empty).hasBody).toBe(false);
});

it("toSummary classifies auth with labels only", () => {
  expect(toSummary(base).auth).toEqual({ state: "unauthn", signals: [] });
  const req = {
    ...base,
    request: { ...base.request, headers: [{ name: "Authorization", value: "Bearer s3cret" }] },
  };
  const auth = toSummary(req).auth;
  expect(auth).toEqual({ state: "authn", signals: [{ kind: "authorization", scheme: "Bearer" }] });
  expect(JSON.stringify(toSummary(req))).not.toContain("s3cret");
});

it("toSummary counts a request body whose fetch failed", () => {
  const failed = { ...base, flags: { ...base.flags, requestBodyIncomplete: true } };
  expect(toSummary(failed).hasBody).toBe(true);
});
