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
