import { beforeEach, describe, expect, it } from "vitest";
import type { HistoryEntryDto, HistorySummaryDto } from "../../shared/dto";
import { history, loadedEntry } from "./bg-client";
import { emitHistoryChange } from "./history-events";
import {
  credentialValueFilter,
  entryContainsCredentialValue,
  findCredentialInHistory,
  visibleIds,
} from "./history-filter";
import { section } from "./nav";

function summary(id: number, url: string): HistorySummaryDto {
  return {
    id,
    requestId: `req-${id}`,
    contextType: "page",
    resourceType: "XHR",
    startedAt: 1000 + id,
    state: "complete",
    flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
    method: "GET",
    url,
    status: 200,
  };
}

function detail(id: number, url: string, authVal: string): HistoryEntryDto {
  const s = summary(id, url);
  return {
    ...s,
    request: {
      method: "GET",
      url,
      httpVersion: "HTTP/1.1",
      headers: [{ name: "Authorization", value: `Bearer ${authVal}` }],
    },
    response: {
      status: 200,
      statusText: "OK",
      httpVersion: "HTTP/1.1",
      headers: [],
    },
  };
}

describe("history-filter credential search", () => {
  beforeEach(() => {
    credentialValueFilter.value = null;
    loadedEntry.value = null;
    history.value = { byId: new Map(), ids: [] };
  });

  it("matches credential value in URL or cached request/response headers and text body", () => {
    const s1 = summary(1, "https://example.com/api?token=tok_url");
    expect(entryContainsCredentialValue(s1, undefined, "tok_url")).toBe(true);
    expect(entryContainsCredentialValue(s1, undefined, "tok_other")).toBe(false);

    const d2 = detail(2, "https://example.com/api", "tok_header");
    expect(entryContainsCredentialValue(summary(2, d2.request.url), d2, "tok_header")).toBe(true);
    expect(entryContainsCredentialValue(summary(2, d2.request.url), d2, "missing")).toBe(false);
  });

  it("filters visibleIds and opens History on findCredentialInHistory", () => {
    const s1 = summary(1, "https://example.com/a?token=shared_tok_1");
    const s2 = summary(2, "https://example.com/b");
    const s3 = summary(3, "https://example.com/c");
    history.value = {
      ids: [1, 2, 3],
      byId: new Map([
        [1, s1],
        [2, s2],
        [3, s3],
      ]),
    };
    loadedEntry.value = { id: 3, entry: detail(3, "https://example.com/c", "shared_tok_1") };

    findCredentialInHistory("shared_tok_1");
    expect(section.value).toBe("History");
    expect(visibleIds.value).toEqual([1, 3]);

    credentialValueFilter.value = null;
    expect(visibleIds.value).toEqual([1, 2, 3]);
  });

  it("matches percent-encoded URLs via safe decodeURIComponent", () => {
    const s = summary(10, "https://example.com/api?token=abc%2Bdef%3D1");
    expect(entryContainsCredentialValue(s, undefined, "abc+def=1")).toBe(true);
    const badPct = summary(11, "https://example.com/api?q=%E0%A4%A");
    expect(entryContainsCredentialValue(badPct, undefined, "missing")).toBe(false);
  });

  it("invalidates cached details on history upsert/eviction events", () => {
    const s1 = summary(1, "https://example.com/a");
    history.value = { ids: [1], byId: new Map([[1, s1]]) };
    loadedEntry.value = { id: 1, entry: detail(1, "https://example.com/a", "tok_stale") };
    credentialValueFilter.value = "tok_stale";
    expect(visibleIds.value).toEqual([1]);

    emitHistoryChange({ kind: "upserts", upserts: [s1], evicted: [] });
    expect(visibleIds.value).toEqual([]);
  });
});
