import { describe, expect, it } from "vitest";
import type { SessionStateDto } from "../../shared/dto";
import { hostOf, isAttachableUrl, pickLayout, tabRelation, type ActiveTab } from "./layout";

const tab: ActiveTab = { id: 1, title: "T", url: "https://example.com/a" };
const attached = (tabId: number, title = "A"): SessionStateDto => ({
  kind: "attached",
  tabId,
  title,
  url: "https://example.com/",
  children: [],
});

describe("pickLayout", () => {
  it("popup is always compact", () => {
    expect(pickLayout("popup", 1200)).toBe("compact");
    expect(pickLayout("popup", 0)).toBe("compact");
  });
  it("dashboard collapses by width", () => {
    expect(pickLayout("dashboard", 1280)).toBe("wide");
    expect(pickLayout("dashboard", 560)).toBe("narrow");
    expect(pickLayout("dashboard", 561)).toBe("wide");
  });
  it("side panel is narrow until wide", () => {
    expect(pickLayout("sidepanel", 400)).toBe("narrow");
    expect(pickLayout("sidepanel", 900)).toBe("wide");
  });
  it("unmeasured width falls back to the surface", () => {
    expect(pickLayout("sidepanel", 0)).toBe("narrow");
    expect(pickLayout("dashboard", 0)).toBe("wide");
  });
});

describe("tabRelation", () => {
  it("no active tab and detached", () =>
    expect(tabRelation(null, { kind: "detached" })).toEqual({ kind: "no-tab" }));
  it("detached with an active tab is free", () =>
    expect(tabRelation(tab, { kind: "error", message: "x" })).toEqual({ kind: "free" }));
  it("attaching is busy", () =>
    expect(tabRelation(tab, { kind: "attaching", tabId: 2 })).toEqual({ kind: "busy" }));
  it("attached to the active tab", () =>
    expect(tabRelation(tab, attached(1))).toEqual({ kind: "here" }));
  it("attached to another tab", () =>
    expect(tabRelation(tab, attached(2, "Other"))).toEqual({ kind: "elsewhere", title: "Other" }));
  it("attached with no active tab is elsewhere", () =>
    expect(tabRelation(null, attached(2, ""))).toEqual({
      kind: "elsewhere",
      title: "https://example.com/",
    }));
});

describe("url helpers", () => {
  it("accepts only http(s)", () => {
    expect(isAttachableUrl("https://example.com")).toBe(true);
    expect(isAttachableUrl("chrome://settings")).toBe(false);
    expect(isAttachableUrl("")).toBe(false);
  });
  it("extracts host, tolerating junk", () => {
    expect(hostOf("https://example.com:8080/x")).toBe("example.com:8080");
    expect(hostOf("nope")).toBe("nope");
  });
});
