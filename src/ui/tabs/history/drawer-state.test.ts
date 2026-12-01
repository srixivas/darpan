import { describe, expect, it } from "vitest";
import { drawerReducer } from "./drawer-state";

describe("drawerReducer", () => {
  it("opens on a narrow row click only", () => {
    expect(drawerReducer(false, { type: "select", narrow: true })).toBe(true);
    expect(drawerReducer(false, { type: "select", narrow: false })).toBe(false);
  });
  it("opens on a focus handoff in the narrow layout only", () => {
    expect(drawerReducer(false, { type: "focus", narrow: true })).toBe(true);
    expect(drawerReducer(false, { type: "focus", narrow: false })).toBe(false);
  });
  it("closes on close", () => expect(drawerReducer(true, { type: "close" })).toBe(false));
  it("a layout change to wide closes it, to narrow never opens it", () => {
    expect(drawerReducer(true, { type: "layout", narrow: false })).toBe(false);
    expect(drawerReducer(false, { type: "layout", narrow: true })).toBe(false);
    expect(drawerReducer(true, { type: "layout", narrow: true })).toBe(true);
  });
});
