import { beforeEach, describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { history } from "./bg-client";
import { applySnapshot } from "./history-store";
import { filterErrors, filterInput, knownHosts, visibleIds } from "./history-filter";

function row(id: number, method: string, url: string): HistorySummaryDto {
  return {
    id,
    requestId: `r${id}`,
    contextType: "page",
    resourceType: "XHR",
    startedAt: id,
    state: "complete",
    flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
    method,
    url,
  };
}

beforeEach(() => {
  filterInput.value = "";
  history.value = applySnapshot([
    row(1, "GET", "https://a.example.com/x"),
    row(2, "POST", "https://b.example.com/y"),
    row(3, "POST", "https://a.example.com/z"),
  ]);
});

describe("history filter state", () => {
  it("shows everything for an empty query", () => {
    expect(visibleIds.value).toEqual([1, 2, 3]);
  });

  it("narrows to matching rows and follows new rows", () => {
    filterInput.value = "method:post host:a.*";
    expect(visibleIds.value).toEqual([3]);
    history.value = applySnapshot([
      ...[...history.value.byId.values()],
      row(4, "POST", "https://a.example.com/w"),
    ]);
    expect(visibleIds.value).toEqual([3, 4]);
  });

  it("keeps the last valid filter while the query is invalid", () => {
    filterInput.value = "method:post";
    expect(visibleIds.value).toEqual([2, 3]);
    filterInput.value = 'method:post "unterminated';
    expect(filterErrors.value).toHaveLength(1);
    expect(visibleIds.value).toEqual([2, 3]);
    filterInput.value = "";
    expect(filterErrors.value).toEqual([]);
    expect(visibleIds.value).toEqual([1, 2, 3]);
  });

  it("lists known hosts sorted", () => {
    expect(knownHosts.value).toEqual(["a.example.com", "b.example.com"]);
  });
});
