import { beforeEach, describe, expect, it } from "vitest";
import type { HistorySummaryDto } from "../../shared/dto";
import { history } from "./bg-client";
import { applySnapshot } from "./history-store";
import {
  filterErrors,
  filterInput,
  knownHosts,
  setRegexRunner,
  visibleIds,
} from "./history-filter";
import type { RegexRunner } from "./regex-runner";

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

const settle = () => new Promise((r) => setTimeout(r, 0));

const inlineRunner: RegexRunner = {
  test: async (source, inputs) => inputs.map((i) => new RegExp(source, "i").test(i)),
};

beforeEach(() => {
  setRegexRunner(inlineRunner);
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

  it("answers re: terms from the worker and keeps the old result until they arrive", async () => {
    filterInput.value = "method:POST";
    expect(visibleIds.value).toEqual([2, 3]);
    filterInput.value = "re:^https://a\\.";
    expect(visibleIds.value).toEqual([2, 3]);
    await settle();
    expect(visibleIds.value).toEqual([1, 3]);
    filterInput.value = "-re:^https://a\\.";
    await settle();
    expect(visibleIds.value).toEqual([2]);
  });

  it("hides rows without an answer under a negated re:, so none flash", async () => {
    filterInput.value = "-re:^https://a\\.";
    await settle();
    expect(visibleIds.value).toEqual([2]);
    let release = (): void => undefined;
    const gate = new Promise<void>((r) => (release = r));
    setRegexRunner({
      test: async (src, inputs) => {
        await gate;
        return inputs.map((i) => new RegExp(src, "i").test(i));
      },
    });
    filterInput.value = "-re:^https://a\\.x";
    history.value = applySnapshot([
      ...[...history.value.byId.values()],
      row(4, "GET", "https://c.example.com/n"),
    ]);
    expect(visibleIds.value).not.toContain(4);
    release();
    await settle();
    expect(visibleIds.value).toContain(4);
  });

  it("a timeout is retried when the history changes and is dropped once the pattern is gone", async () => {
    let fail = true;
    setRegexRunner({
      test: async (src, inputs) =>
        fail ? "timeout" : inputs.map((i) => new RegExp(src, "i").test(i)),
    });
    filterInput.value = "re:b\\.";
    await settle();
    expect(filterErrors.value).toHaveLength(1);
    fail = false;
    history.value = applySnapshot([...history.value.byId.values()]);
    await settle();
    expect(filterErrors.value).toEqual([]);
    expect(visibleIds.value).toEqual([2]);
  });

  it("shows an error and keeps the previous result when a pattern is too slow", async () => {
    filterInput.value = "method:GET";
    expect(visibleIds.value).toEqual([1]);
    setRegexRunner({ test: async () => "timeout" });
    filterInput.value = "re:a?a?a?b";
    await settle();
    expect(filterErrors.value[0]?.message).toMatch(/took over 200 ms on 3 rows/);
    expect(visibleIds.value).toEqual([1]);
    filterInput.value = "method:POST";
    expect(filterErrors.value).toEqual([]);
    expect(visibleIds.value).toEqual([2, 3]);
  });
});
