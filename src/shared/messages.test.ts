import { describe, expect, it } from "vitest";
import { isBgToUi, isUiToBg, PORT_NAME } from "./messages";

const state = { kind: "detached" };
const summary = { id: 1, requestId: "r" };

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
  ])("accepts %j", (v) => expect(isUiToBg(v)).toBe(true));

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
  ])("rejects %j", (v) => expect(isUiToBg(v)).toBe(false));
});

describe("isBgToUi", () => {
  it.each([
    { type: "pong", version: "1" },
    { type: "state", state },
    { type: "snapshot", state, entries: [summary] },
    { type: "snapshot", state, entries: [] },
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
  ])("rejects %j", (v) => expect(isBgToUi(v)).toBe(false));
});
