import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE } from "./filter/scope";
import { isEntry, isIntercept, isSummary } from "./dto-guard";

const base = {
  id: 1,
  requestId: "r",
  contextType: "page",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/",
};

describe("isSummary kind field", () => {
  it("accepts a kind summary and its absence", () => {
    expect(isSummary(base)).toBe(true);
    const kind = {
      req: "graphql",
      res: "json",
      gql: { op: "mutation", name: "Op", batch: 2, introspection: true },
      mismatch: { side: "response", declared: null, looks: "html" },
    };
    expect(isSummary({ ...base, kind })).toBe(true);
  });

  it("rejects unknown keys and malformed fields", () => {
    expect(isSummary({ ...base, kind: { req: "nope" } })).toBe(false);
    expect(isSummary({ ...base, kind: { req: "json", gql: { op: "delete" } } })).toBe(false);
    expect(isSummary({ ...base, kind: { req: "json", mismatch: { side: "x" } } })).toBe(false);
    expect(isSummary({ ...base, kind: "graphql" })).toBe(false);
  });
});

const entryBase = {
  id: 1,
  requestId: "r",
  contextType: "page",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  request: { method: "GET", url: "https://example.com/", httpVersion: "h2", headers: [] },
};

const pausedBase = {
  id: "root:f1",
  stage: "request",
  method: "GET",
  url: "https://example.com/",
  resourceType: "Fetch",
  pausedAt: 1,
  rev: 0,
  redirect: false,
  streaming: false,
  hasDraft: false,
  notes: [],
  setCookies: [],
};

const interceptState = {
  requests: true,
  requestsPhase: "on",
  seq: 1,
  uncovered: 0,
  responses: false,
  responseMode: "marked",
  overflow: 0,
  scope: DEFAULT_SCOPE,
};

describe("initiator guards on entry and paused", () => {
  const validInitiator = {
    type: "script",
    hasUserGesture: true,
    frames: [
      { functionName: "go", url: "https://example.com/app.js", lineNumber: 1, columnNumber: 2 },
    ],
  };

  it("accepts valid initiator or its absence on entry and paused", () => {
    expect(isEntry(entryBase)).toBe(true);
    expect(isEntry({ ...entryBase, initiator: validInitiator })).toBe(true);
    expect(isIntercept({ state: interceptState, queue: [pausedBase] })).toBe(true);
    expect(
      isIntercept({ state: interceptState, queue: [{ ...pausedBase, initiator: validInitiator }] }),
    ).toBe(true);
  });

  it("rejects malformed initiator on entry and paused", () => {
    expect(isEntry({ ...entryBase, initiator: { type: "bogus", hasUserGesture: false } })).toBe(
      false,
    );
    expect(isEntry({ ...entryBase, initiator: { type: "script" } })).toBe(false);
    expect(
      isEntry({
        ...entryBase,
        initiator: {
          type: "script",
          hasUserGesture: false,
          frames: [{ url: "https://example.com/a.js", lineNumber: -1, columnNumber: 0 }],
        },
      }),
    ).toBe(false);
    expect(
      isIntercept({
        state: interceptState,
        queue: [{ ...pausedBase, initiator: { type: "parser", hasUserGesture: "yes" } }],
      }),
    ).toBe(false);
  });

  it("rejects sparse frames, oversized fields, array-as-initiator, and negative/float line numbers", () => {
    const sparseFrames = new Array(2);
    sparseFrames[1] = { url: "https://example.com/a.js", lineNumber: 0, columnNumber: 0 };
    expect(
      isEntry({
        ...entryBase,
        initiator: { type: "script", hasUserGesture: false, frames: sparseFrames },
      }),
    ).toBe(false);

    const tooManyFrames = Array.from({ length: 17 }, () => ({
      url: "https://example.com/a.js",
      lineNumber: 0,
      columnNumber: 0,
    }));
    expect(
      isEntry({
        ...entryBase,
        initiator: { type: "script", hasUserGesture: false, frames: tooManyFrames },
      }),
    ).toBe(false);

    expect(
      isEntry({
        ...entryBase,
        initiator: { type: "parser", hasUserGesture: false, url: "a".repeat(2049) },
      }),
    ).toBe(false);

    expect(
      isEntry({
        ...entryBase,
        initiator: {
          type: "script",
          hasUserGesture: false,
          frames: [
            {
              functionName: "f".repeat(129),
              url: "https://example.com/a.js",
              lineNumber: 0,
              columnNumber: 0,
            },
          ],
        },
      }),
    ).toBe(false);

    expect(
      isEntry({
        ...entryBase,
        initiator: { type: "script", hasUserGesture: false, requestId: "r".repeat(257) },
      }),
    ).toBe(false);

    const arrayInitiator = Object.assign([], { type: "script", hasUserGesture: false });
    expect(isEntry({ ...entryBase, initiator: arrayInitiator })).toBe(false);

    const arrayFrame = Object.assign([], {
      url: "https://example.com/a.js",
      lineNumber: 0,
      columnNumber: 0,
    });
    expect(
      isEntry({
        ...entryBase,
        initiator: { type: "script", hasUserGesture: false, frames: [arrayFrame] },
      }),
    ).toBe(false);

    expect(
      isEntry({
        ...entryBase,
        initiator: {
          type: "parser",
          hasUserGesture: false,
          url: "https://example.com/",
          lineNumber: 1.5,
        },
      }),
    ).toBe(false);
    expect(
      isEntry({
        ...entryBase,
        initiator: {
          type: "parser",
          hasUserGesture: false,
          url: "https://example.com/",
          lineNumber: -1,
        },
      }),
    ).toBe(false);
  });
});

describe("tab identity fields", () => {
  const tab = { tabId: 4, tabEpoch: 2, tabTitle: "Docs" };
  it("accepts valid values and their absence", () => {
    expect(isSummary({ ...base, ...tab })).toBe(true);
    expect(isEntry({ ...entryBase, ...tab })).toBe(true);
    expect(isSummary({ ...base, tabId: 0 })).toBe(true);
  });
  it.each([
    { tabId: "4" },
    { tabId: -1 },
    { tabId: 1.5 },
    { tabId: Number.NaN },
    { tabEpoch: -2 },
    { tabEpoch: 0.5 },
    { tabTitle: 5 },
    { tabTitle: "x".repeat(81) },
  ])("rejects %j", (bad) => {
    expect(isSummary({ ...base, ...bad })).toBe(false);
    expect(isEntry({ ...entryBase, ...bad })).toBe(false);
  });
});
