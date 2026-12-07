import { describe, expect, it, vi } from "vitest";
import type { HistoryEntryDto, PausedItemDto } from "../../../shared/dto";
import * as clipboard from "../../components/clipboard";
import type { CopyCurlOutcome, HistoryDetailActionCtx, InterceptItemActionCtx } from "../context";
import { copyCurlAction } from "./copy-curl";

const entry: HistoryEntryDto = {
  id: 1,
  requestId: "r1",
  contextType: "page",
  resourceType: "XHR",
  startedAt: 1,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  request: {
    method: "GET",
    url: "https://example.com/items",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Authorization", value: "Bearer tok123" }],
  },
};

const paused: PausedItemDto = {
  id: "p1",
  stage: "response",
  method: "GET",
  url: "https://example.com/items",
  resourceType: "XHR",
  pausedAt: 0,
  status: 200,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};

describe("copyCurlAction", () => {
  it("disables on response-stage or still-loading intercept items with clear reasons", () => {
    const respCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: paused,
      raw: "HTTP/1.1 200 OK\r\n\r\n",
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(copyCurlAction.enabled(respCtx)).toEqual({
      ok: false,
      reason: "Only requests can be copied as cURL",
    });

    const loadingCtx: InterceptItemActionCtx = {
      surface: "intercept-item",
      item: { ...paused, stage: "request" },
      canAct: true,
      interceptResponse: false,
      responsesOff: false,
    };
    expect(copyCurlAction.enabled(loadingCtx)).toEqual({
      ok: false,
      reason: "Request is still loading",
    });
  });

  it("redacts secrets by default, includes them when opted in, and reports fallback on clipboard denial", async () => {
    let written = "";
    const copySpy = vi.spyOn(clipboard, "copyText").mockImplementation(async (t) => {
      written = t;
      return true;
    });
    const outcomes: CopyCurlOutcome[] = [];
    const baseCtx: HistoryDetailActionCtx = {
      surface: "history-detail",
      entry,
      entries: [],
      fetchEntry: async () => null,
      selectHistoryEntry: () => undefined,
      openTab: () => undefined,
      onCopyCurlResult: (o) => outcomes.push(o),
    };

    await copyCurlAction.run(baseCtx);
    expect(written).toContain("<redacted>");
    expect(written).not.toContain("tok123");
    expect(outcomes.at(-1)).toEqual({ kind: "copied", status: "Copied" });

    await copyCurlAction.run({ ...baseCtx, includeSecrets: true });
    expect(written).toContain("tok123");
    expect(outcomes.at(-1)).toEqual({ kind: "copied", status: "Copied with secrets" });

    copySpy.mockResolvedValueOnce(false);
    await copyCurlAction.run(baseCtx);
    expect(outcomes.at(-1)?.kind).toBe("fallback");

    copySpy.mockRestore();
  });
});
