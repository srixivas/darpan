import { describe, expect, it } from "vitest";
import { DOUBLE_PRESS_MS, isAccidentalRepeat, noteAction, noteUserSelection } from "./action-guard";

describe("action guard", () => {
  it("allows the first action", () => {
    noteUserSelection();
    expect(isAccidentalRepeat(1_000)).toBe(false);
  });

  it("blocks a press right after an action, and allows one after the window", () => {
    noteAction(1_000);
    expect(isAccidentalRepeat(1_000 + DOUBLE_PRESS_MS - 1)).toBe(true);
    expect(isAccidentalRepeat(1_000 + DOUBLE_PRESS_MS)).toBe(false);
  });

  it("lets a deliberate selection through at once", () => {
    noteAction(1_000);
    noteUserSelection();
    expect(isAccidentalRepeat(1_050)).toBe(false);
  });
});
