import { expect, it, vi } from "vitest";
import { summarizeKinds } from "../../shared/kind";
import { toSummary, type HistoryEntry } from "./types";

vi.mock("../../shared/kind", async (original) => {
  const actual = await original<typeof import("../../shared/kind")>();
  return { ...actual, summarizeKinds: vi.fn(actual.summarizeKinds) };
});

it("toSummary flattens request/response fields", () => {
  const e: HistoryEntry = {
    id: 1,
    requestId: "r",
    tabId: 5,
    tabEpoch: 2,
    tabTitle: "Docs",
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
  expect(s).toMatchObject({ tabId: 5, tabEpoch: 2, tabTitle: "Docs", contextType: "page" });
  expect(s).not.toHaveProperty("request");
  expect(s).not.toHaveProperty("response");
});

const base: HistoryEntry = {
  id: 1,
  requestId: "r",
  tabId: 5,
  tabEpoch: 2,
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

it("toSummary keeps kind labels and never body values", () => {
  const text = JSON.stringify({ query: "mutation Op { drop(secret: 42) }", operationName: "Op" });
  const req = {
    ...base,
    request: {
      ...base.request,
      method: "POST",
      headers: [{ name: "Content-Type", value: "application/json" }],
      body: { base64: btoa(text) },
    },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Content-Type", value: "text/html" }],
      body: { base64: btoa('{"data":{"drop":true}}') },
    },
  };
  const summary = toSummary(req);
  expect(summary.kind).toEqual({
    req: "graphql",
    res: "html",
    gql: { op: "mutation", name: "Op" },
    mismatch: { side: "response", declared: "text/html", looks: "json" },
  });
  expect(JSON.stringify(summary)).not.toContain("secret");
});

it("toSummary detects kinds once per unchanged entry and again when a body lands", () => {
  const spy = vi.mocked(summarizeKinds);
  const entry = { ...base, request: { ...base.request, method: "POST" } };
  spy.mockClear();
  toSummary(entry);
  toSummary(entry);
  expect(spy).toHaveBeenCalledTimes(1);
  entry.response = {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [],
    body: { base64: btoa("{}") },
  };
  toSummary(entry);
  toSummary(entry);
  expect(spy).toHaveBeenCalledTimes(2);
});
