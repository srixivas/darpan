import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE } from "./filter/scope";
import {
  isBgToUi,
  isUiToBg,
  MAX_IDS,
  MAX_RAW_CHARS,
  MAX_REPEATER_ID_CHARS,
  PORT_NAME,
} from "./messages";

const state = { kind: "detached" };
const summary = {
  id: 1,
  requestId: "r",
  contextType: "page",
  resourceType: "Fetch",
  startedAt: 1,
  state: "complete",
  flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
  method: "GET",
  url: "https://example.com/",
  status: 200,
};
/** A copy without the given keys (a DTO missing required fields). */
const omit = (o: object, ...keys: string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const entryBase = omit(summary, "method", "url", "status");
const entry = {
  ...entryBase,
  request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
  response: {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "a", value: "b" }],
  },
};
const paused = {
  id: "root:1",
  stage: "request",
  method: "GET",
  url: "https://example.com/",
  resourceType: "Fetch",
  pausedAt: 1,
  rev: 1,
  redirect: false,
  notes: [],
  setCookies: [],
  streaming: false,
  hasDraft: false,
};
const intercept = {
  state: {
    requests: false,
    requestsPhase: "off",
    seq: 0,
    uncovered: 0,
    responses: false,
    responseMode: "off",
    scope: DEFAULT_SCOPE,
    overflow: 0,
  },
  queue: [paused],
};
const attached = {
  kind: "attached",
  tabId: 1,
  title: "t",
  url: "https://example.com/",
  children: [{ sessionId: "s", type: "iframe", url: "https://example.com/f" }],
};
const ids = (n: number) => Array.from({ length: n }, (_, i) => `root:${i}`);

describe("messages", () => {
  it("exposes the UI port name", () => expect(PORT_NAME).toBe("darpan-ui"));
});

describe("isUiToBg", () => {
  it.each([
    { type: "ping" },
    { type: "attach", tabId: 3 },
    { type: "detach" },
    { type: "notice.dismiss" },
    { type: "getSnapshot" },
    { type: "getEntry", id: 7 },
    { type: "history.loadBody", id: 7 },
    { type: "clearHistory" },
    { type: "intercept.set", requests: true },
    { type: "intercept.responses", enabled: false },
    { type: "intercept.responses", enabled: false, mode: "off" },
    { type: "intercept.responses", enabled: false, mode: "marked" },
    { type: "intercept.responses", enabled: true, mode: "all" },
    { type: "intercept.scope", scope: DEFAULT_SCOPE },
    { type: "intercept.forward", id: "root:1" },
    { type: "intercept.forward", id: "root:1", raw: "GET / HTTP/1.1\r\n\r\n" },
    { type: "intercept.forward", id: "root:1", raw: "", interceptResponse: true },
    { type: "intercept.forward", id: "x".repeat(200) },
    { type: "intercept.drop", id: "root:1" },
    { type: "intercept.loadBody", id: "root:1:response" },
    { type: "intercept.forwardMany", ids: ids(MAX_IDS) },
    { type: "intercept.dropMany", ids: [] },
    { type: "intercept.forwardAll" },
    { type: "intercept.draft", id: "root:1", edited: true },
    { type: "intercept.draft", id: "root:1", edited: false },
    { type: "intercept.getRaw", id: "root:1" },
    { type: "intercept.resync" },
    { type: "hello", surface: "dashboard" },
    { type: "hello", surface: "sidepanel" },
    { type: "hello", surface: "popup" },
    { type: "ui.setIconAction", mode: "popup" },
    { type: "ui.setIconAction", mode: "sidepanel" },
    { type: "ui.setIconAction", mode: "dashboard" },
    { type: "ui.ackResponsibleUse", version: 1 },
    {
      type: "repeater.send",
      id: "tab-1",
      raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
      followRedirects: true,
    },
    {
      type: "repeater.send",
      id: "tab-1",
      raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
      followRedirects: false,
      scheme: "http",
    },
    {
      type: "repeater.send",
      id: "tab-1",
      raw: "GET / HTTP/1.1\r\nHost: example.com\r\n\r\n",
      followRedirects: true,
      scheme: "https",
    },
    {
      type: "repeater.send",
      id: "x".repeat(MAX_REPEATER_ID_CHARS),
      raw: "",
      followRedirects: false,
    },
  ])("accepts %j", (v) => expect(isUiToBg(v)).toBe(true));

  it("accepts a raw edit of exactly the maximum size", () => {
    const raw = "a".repeat(MAX_RAW_CHARS);
    expect(isUiToBg({ type: "intercept.forward", id: "root:1", raw })).toBe(true);
    expect(isUiToBg({ type: "intercept.forward", id: "root:1", raw: raw + "a" })).toBe(false);
    expect(isUiToBg({ type: "repeater.send", id: "tab-1", raw, followRedirects: false })).toBe(
      true,
    );
    expect(
      isUiToBg({ type: "repeater.send", id: "tab-1", raw: raw + "a", followRedirects: false }),
    ).toBe(false);
  });

  it.each([
    null,
    1,
    "ping",
    {},
    { type: "nope" },
    { type: "attach" },
    { type: "attach", tabId: "3" },
    { type: "attach", tabId: 1.5 },
    { type: "attach", tabId: 0 },
    { type: "attach", tabId: -1 },
    { type: "getEntry" },
    { type: "history.loadBody", id: "7" },
    { type: "getEntry", id: null },
    { type: "intercept.set" },
    { type: "intercept.set", requests: "yes" },
    { type: "intercept.responses", enabled: 1 },
    { type: "intercept.responses", enabled: false, mode: "some" },
    { type: "intercept.responses", enabled: true, mode: 1 },
    { type: "intercept.scope" },
    { type: "intercept.scope", scope: { ...DEFAULT_SCOPE, methods: ["get"] } },
    {
      type: "intercept.scope",
      scope: { ...DEFAULT_SCOPE, include: [{ pattern: "(", regex: true }] },
    },
    { type: "intercept.forward" },
    { type: "intercept.forward", id: "" },
    { type: "intercept.forward", id: 1 },
    { type: "intercept.forward", id: "x".repeat(201) },
    { type: "intercept.forward", id: "root:1", raw: 5 },
    { type: "intercept.forward", id: "root:1", interceptResponse: "yes" },
    { type: "intercept.drop", id: "" },
    { type: "intercept.loadBody", id: "" },
    { type: "intercept.forwardMany" },
    { type: "intercept.forwardMany", ids: "root:1" },
    { type: "intercept.forwardMany", ids: [""] },
    { type: "intercept.dropMany", ids: ids(MAX_IDS + 1) },
    { type: "intercept.draft", id: "root:1" },
    { type: "intercept.getRaw" },
    { type: "intercept.getRaw", id: "" },
    { type: "intercept.draft", id: "", edited: true },
    { type: "intercept.draft", id: "root:1", edited: "yes" },
    { type: "repeater.send" },
    { type: "repeater.send", id: "", raw: "GET /", followRedirects: true },
    {
      type: "repeater.send",
      id: "x".repeat(MAX_REPEATER_ID_CHARS + 1),
      raw: "GET /",
      followRedirects: true,
    },
    { type: "repeater.send", id: 1, raw: "GET /", followRedirects: true },
    { type: "repeater.send", id: "t1", raw: 123, followRedirects: true },
    { type: "repeater.send", id: "t1", raw: "GET /", followRedirects: "yes" },
    { type: "repeater.send", id: "t1", raw: "GET /", followRedirects: true, scheme: "ftp" },
    { type: "repeater.send", id: "t1", raw: "GET /", followRedirects: true, scheme: "" },
    { type: "repeater.send", id: "t1", raw: "GET /", followRedirects: true, scheme: 1 },
  ])("rejects %j", (v) => expect(isUiToBg(v)).toBe(false));
});

describe("isBgToUi", () => {
  it.each([
    { type: "pong", version: "1" },
    { type: "state", state },
    { type: "state", state: attached },
    { type: "state", state: { kind: "attaching", tabId: 2 } },
    { type: "state", state: { kind: "error", message: "x" } },
    { type: "state", state: { kind: "detached", reason: "user" } },
    { type: "state", state: { kind: "detached", reason: "user-canceled" } },
    { type: "state", state: { kind: "detached", reason: "devtools" } },
    { type: "state", state: { kind: "detached", reason: "discarded" } },
    { type: "state", state: { kind: "detached", reason: "unknown" } },
    { type: "snapshot", state, entries: [summary] },
    { type: "snapshot", state, entries: [] },
    { type: "snapshot", state, entries: [], intercept: { ...intercept, v: 0 } },
    { type: "history.cleared" },
    { type: "intercept.state", v: 3, ...intercept, total: 9 },
    {
      type: "intercept.delta",
      v: 2,
      state: intercept.state,
      upserts: [paused],
      removed: ["root:2"],
      draftOn: ["root:3"],
      draftOff: [],
    },
    { type: "intercept.raw", id: "root:1", text: { id: "root:1", rev: 1, raw: "GET / HTTP/1.1" } },
    { type: "intercept.raw", id: "root:1", text: null },
    { type: "intercept.state", v: 1, ...intercept },
    { type: "intercept.result", result: { id: "root:1", ok: true, warnings: [] } },
    { type: "history", upserts: [summary] },
    { type: "entry", entry: null, id: 2 },
    { type: "entry", entry, id: 1 },
    { type: "error", message: "boom" },
    { type: "error", message: "boom", ids: ["root:1"] },
    {
      type: "intercept.state",
      v: 1,
      ...intercept,
      queue: [{ ...paused, stage: "response", status: 200, bodyUnavailable: "loading" }],
    },
  ])("accepts %j", (v) => expect(isBgToUi(v)).toBe(true));

  it.each([
    null,
    "pong",
    {},
    { type: "nope" },
    { type: "pong" },
    { type: "state" },
    { type: "state", state: 1 },
    { type: "snapshot", state },
    { type: "snapshot", state, entries: [{}] },
    { type: "history", upserts: "x" },
    { type: "history", upserts: [{ id: "1" }] },
    { type: "entry", id: 1 },
    { type: "entry", entry: {}, id: 1 },
    { type: "error" },
    { type: "error", message: "boom", ids: [1] },
    { type: "snapshot", state, entries: [], intercept: 1 },
    { type: "intercept.state", state: intercept.state },
    { type: "intercept.state", state: 1, queue: [] },
    { type: "intercept.state", v: 1, ...intercept, queue: [{}] },
    { type: "intercept.state", ...intercept },
    { type: "snapshot", state, entries: [], intercept },
    { type: "intercept.delta", v: 1, state: intercept.state },
    {
      type: "intercept.delta",
      v: "1",
      state: intercept.state,
      upserts: [],
      removed: [],
      draftOn: [],
      draftOff: [],
    },
    {
      type: "intercept.delta",
      v: 1,
      state: intercept.state,
      upserts: [{}],
      removed: [],
      draftOn: [],
      draftOff: [],
    },
    {
      type: "intercept.delta",
      v: 1,
      state: intercept.state,
      upserts: [],
      removed: [1],
      draftOn: [],
      draftOff: [],
    },
    { type: "intercept.raw", id: "", text: null },
    { type: "intercept.raw", id: "root:1", text: { id: "root:1", rev: 1 } },
    { type: "intercept.raw", id: "root:1" },
    { type: "intercept.result" },
    { type: "intercept.result", result: { ok: true } },
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));

  const noFlags = omit(summary, "flags");
  const noUrl = omit(summary, "url");
  const noDraft = omit(paused, "hasDraft");
  const noOverflow = omit(intercept.state, "overflow");
  const noResponseMode = omit(intercept.state, "responseMode");
  it.each([
    ["state of unknown kind", { type: "state", state: { kind: "gone" } }],
    [
      "detached with an unknown reason",
      { type: "state", state: { kind: "detached", reason: "x" } },
    ],
    ["attaching without a tab", { type: "state", state: { kind: "attaching" } }],
    ["attached without children", { type: "state", state: { ...attached, children: undefined } }],
    ["attached with a bad child", { type: "state", state: { ...attached, children: [{}] } }],
    ["error without a message", { type: "state", state: { kind: "error" } }],
    ["summary without flags", { type: "history", upserts: [noFlags] }],
    ["summary without url", { type: "history", upserts: [noUrl] }],
    ["summary with a bad state", { type: "history", upserts: [{ ...summary, state: "odd" }] }],
    [
      "summary with a bad context type",
      { type: "history", upserts: [{ ...summary, contextType: "window" }] },
    ],
    [
      "summary with a malformed optional flag",
      { type: "history", upserts: [{ ...summary, flags: { ...summary.flags, edited: "yes" } }] },
    ],
    ["summary with a bad session id", { type: "history", upserts: [{ ...summary, sessionId: 1 }] }],
    ["summary with a bad MIME type", { type: "history", upserts: [{ ...summary, mimeType: 1 }] }],
    ["summary with a string status", { type: "history", upserts: [{ ...summary, status: "200" }] }],
    ["entry without a request", { type: "entry", id: 1, entry: entryBase }],
    [
      "entry with bad headers",
      { type: "entry", id: 1, entry: { ...entry, request: { ...entry.request, headers: [1] } } },
    ],
    ["entry with a bad response", { type: "entry", id: 1, entry: { ...entry, response: {} } }],
    [
      "paused item without rev",
      { type: "intercept.state", v: 1, ...intercept, queue: [{ id: "x" }] },
    ],
    [
      "paused item without hasDraft",
      { type: "intercept.state", v: 1, ...intercept, queue: [noDraft] },
    ],
    [
      "paused item with a bad stage",
      { type: "intercept.state", v: 1, ...intercept, queue: [{ ...paused, stage: "both" }] },
    ],
    [
      "paused item with non-string notes",
      { type: "intercept.state", v: 1, ...intercept, queue: [{ ...paused, notes: [1] }] },
    ],
    [
      "intercept state without overflow",
      { type: "intercept.state", v: 1, queue: [], state: noOverflow },
    ],
    [
      "intercept state without responseMode",
      { type: "intercept.state", v: 1, queue: [], state: noResponseMode },
    ],
    [
      "intercept state with a bad responseMode",
      {
        type: "intercept.state",
        v: 1,
        queue: [],
        state: { ...intercept.state, responseMode: "some" },
      },
    ],
    [
      "intercept state with a bad scope",
      { type: "intercept.state", v: 1, queue: [], state: { ...intercept.state, scope: {} } },
    ],
    ["result without warnings", { type: "intercept.result", result: { id: "root:1", ok: true } }],
  ])("rejects a malformed DTO: %s", (_why, v) => expect(isBgToUi(v)).toBe(false));
});

describe("surface and icon action messages", () => {
  it.each([
    { type: "hello" },
    { type: "hello", surface: "tab" },
    { type: "hello", surface: 1 },
    { type: "ui.setIconAction" },
    { type: "ui.setIconAction", mode: "sidePanel" },
    { type: "ui.setIconAction", mode: null },
    { type: "ui.ackResponsibleUse" },
    { type: "ui.ackResponsibleUse", version: 0 },
    { type: "ui.ackResponsibleUse", version: -1 },
    { type: "ui.ackResponsibleUse", version: 1.5 },
    { type: "ui.ackResponsibleUse", version: "1" },
  ])("rejects %j", (v) => expect(isUiToBg(v)).toBe(false));

  it("accepts ui.state and a snapshot carrying ui settings", () => {
    expect(
      isBgToUi({ type: "ui.state", ui: { iconAction: "popup", responsibleUseAcked: true } }),
    ).toBe(true);
    expect(
      isBgToUi({
        type: "snapshot",
        state,
        entries: [],
        ui: { iconAction: "dashboard", responsibleUseAcked: false },
      }),
    ).toBe(true);
  });
  it.each([
    { type: "ui.state" },
    { type: "ui.state", ui: { iconAction: "x", responsibleUseAcked: true } },
    { type: "ui.state", ui: { iconAction: "popup" } },
    { type: "ui.state", ui: { iconAction: "popup", responsibleUseAcked: "yes" } },
    { type: "snapshot", state, entries: [], ui: { iconAction: 3, responsibleUseAcked: true } },
    { type: "snapshot", state, entries: [], ui: { iconAction: "popup" } },
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));
});

describe("repeater result messages", () => {
  const result = {
    status: 200,
    statusText: "OK",
    httpVersion: "HTTP/1.1",
    headers: [{ name: "Set-Cookie", value: "a=1" }],
    body: { base64: "aGk=" },
    timings: { sentAt: 1000, ms: 42 },
    size: 2,
    warnings: [],
  };

  it("accepts valid repeater.result payloads", () => {
    expect(isBgToUi({ type: "repeater.result", id: "tab-1", result })).toBe(true);
    expect(
      isBgToUi({
        type: "repeater.result",
        id: "x".repeat(MAX_REPEATER_ID_CHARS),
        result: {
          status: 0,
          statusText: "",
          httpVersion: "HTTP/1.1",
          headers: [],
          timings: { sentAt: 1000, ms: 30000 },
          size: 0,
          warnings: ["warn"],
          error: "timed out",
        },
      }),
    ).toBe(true);
  });

  it.each([
    { type: "repeater.result" },
    { type: "repeater.result", id: "", result },
    { type: "repeater.result", id: "x".repeat(MAX_REPEATER_ID_CHARS + 1), result },
    { type: "repeater.result", id: "tab-1", result: null },
    { type: "repeater.result", id: "tab-1", result: { ...result, status: -1 } },
    { type: "repeater.result", id: "tab-1", result: { ...result, status: 200.5 } },
    { type: "repeater.result", id: "tab-1", result: { ...result, statusText: 1 } },
    { type: "repeater.result", id: "tab-1", result: { ...result, httpVersion: 1 } },
    { type: "repeater.result", id: "tab-1", result: { ...result, headers: ["bad"] } },
    { type: "repeater.result", id: "tab-1", result: { ...result, body: { base64: 1 } } },
    { type: "repeater.result", id: "tab-1", result: { ...result, timings: { sentAt: -1, ms: 0 } } },
    { type: "repeater.result", id: "tab-1", result: { ...result, timings: { sentAt: 0 } } },
    { type: "repeater.result", id: "tab-1", result: { ...result, size: -1 } },
    { type: "repeater.result", id: "tab-1", result: { ...result, warnings: [1] } },
    { type: "repeater.result", id: "tab-1", result: { ...result, error: 1 } },
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));
});
