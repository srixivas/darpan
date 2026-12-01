import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE } from "./filter/scope";
import { isBgToUi, isUiToBg, MAX_IDS, MAX_RAW_CHARS, PORT_NAME } from "./messages";

const state = { kind: "detached" };
const summary = { id: 1, requestId: "r" };
const intercept = {
  state: { requests: false, responses: false, scope: DEFAULT_SCOPE },
  queue: [{ id: "root:1", stage: "request" }],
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
    { type: "getSnapshot" },
    { type: "getEntry", id: 7 },
    { type: "clearHistory" },
    { type: "intercept.set", requests: true },
    { type: "intercept.responses", enabled: false },
    { type: "intercept.scope", scope: DEFAULT_SCOPE },
    { type: "intercept.forward", id: "root:1" },
    { type: "intercept.forward", id: "root:1", raw: "GET / HTTP/1.1\r\n\r\n" },
    { type: "intercept.forward", id: "root:1", raw: "", interceptResponse: true },
    { type: "intercept.forward", id: "x".repeat(200) },
    { type: "intercept.drop", id: "root:1" },
    { type: "intercept.forwardMany", ids: ids(MAX_IDS) },
    { type: "intercept.dropMany", ids: [] },
    { type: "intercept.forwardAll" },
    { type: "hello", surface: "dashboard" },
    { type: "hello", surface: "sidepanel" },
    { type: "hello", surface: "popup" },
    { type: "ui.setIconAction", mode: "popup" },
    { type: "ui.setIconAction", mode: "sidepanel" },
    { type: "ui.setIconAction", mode: "dashboard" },
  ])("accepts %j", (v) => expect(isUiToBg(v)).toBe(true));

  it("accepts a raw edit of exactly the maximum size", () => {
    const raw = "a".repeat(MAX_RAW_CHARS);
    expect(isUiToBg({ type: "intercept.forward", id: "root:1", raw })).toBe(true);
    expect(isUiToBg({ type: "intercept.forward", id: "root:1", raw: raw + "a" })).toBe(false);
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
    { type: "getEntry", id: null },
    { type: "intercept.set" },
    { type: "intercept.set", requests: "yes" },
    { type: "intercept.responses", enabled: 1 },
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
    { type: "intercept.forwardMany" },
    { type: "intercept.forwardMany", ids: "root:1" },
    { type: "intercept.forwardMany", ids: [""] },
    { type: "intercept.dropMany", ids: ids(MAX_IDS + 1) },
  ])("rejects %j", (v) => expect(isUiToBg(v)).toBe(false));
});

describe("isBgToUi", () => {
  it.each([
    { type: "pong", version: "1" },
    { type: "state", state },
    { type: "snapshot", state, entries: [summary] },
    { type: "snapshot", state, entries: [] },
    { type: "snapshot", state, entries: [], intercept },
    { type: "intercept.state", ...intercept },
    { type: "intercept.result", result: { id: "root:1", ok: true, warnings: [] } },
    { type: "history", upserts: [summary] },
    { type: "entry", entry: null, id: 2 },
    { type: "entry", entry: summary, id: 1 },
    { type: "error", message: "boom" },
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
    { type: "snapshot", state, entries: [], intercept: 1 },
    { type: "intercept.state", state: intercept.state },
    { type: "intercept.state", state: 1, queue: [] },
    { type: "intercept.state", ...intercept, queue: [{}] },
    { type: "intercept.result" },
    { type: "intercept.result", result: { ok: true } },
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));
});

describe("surface and icon action messages", () => {
  it.each([
    { type: "hello" },
    { type: "hello", surface: "tab" },
    { type: "hello", surface: 1 },
    { type: "ui.setIconAction" },
    { type: "ui.setIconAction", mode: "sidePanel" },
    { type: "ui.setIconAction", mode: null },
  ])("rejects %j", (v) => expect(isUiToBg(v)).toBe(false));

  it("accepts ui.state and a snapshot carrying ui settings", () => {
    expect(isBgToUi({ type: "ui.state", ui: { iconAction: "popup" } })).toBe(true);
    expect(
      isBgToUi({ type: "snapshot", state, entries: [], ui: { iconAction: "dashboard" } }),
    ).toBe(true);
  });
  it.each([
    { type: "ui.state" },
    { type: "ui.state", ui: { iconAction: "x" } },
    { type: "snapshot", state, entries: [], ui: { iconAction: 3 } },
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));
});
