import { describe, expect, it, vi } from "vitest";
import {
  MENU_EDGE_MARGIN,
  claimActiveMenu,
  clampMenuPosition,
  closeActiveMenu,
  firstEnabledIndex,
  lastEnabledIndex,
  menuKeyNextIndex,
  nextEnabledIndex,
  typeAheadIndex,
  type MenuNavItem,
} from "./action-menu-state";

const ITEMS: readonly MenuNavItem[] = [
  { id: "send", label: "Send to Repeater", enabled: true },
  { id: "curl", label: "Copy as curl", enabled: false },
  { id: "llm", label: "Copy for LLM", enabled: true },
  { id: "url", label: "Copy URL", enabled: true },
  { id: "drop", label: "Drop", enabled: true },
];

describe("clampMenuPosition", () => {
  it("keeps anchor unchanged when menu fits inside viewport", () => {
    expect(
      clampMenuPosition(
        { x: 100, y: 80 },
        { width: 200, height: 150 },
        { width: 800, height: 600 },
      ),
    ).toEqual({ x: 100, y: 80 });
  });

  it("clamps right and bottom overflow with margin", () => {
    expect(
      clampMenuPosition(
        { x: 350, y: 380 },
        { width: 200, height: 150 },
        { width: 360, height: 400 },
      ),
    ).toEqual({
      x: 360 - 200 - MENU_EDGE_MARGIN,
      y: 400 - 150 - MENU_EDGE_MARGIN,
    });
  });

  it("clamps negative or tiny coordinates to margin even in compact popup", () => {
    expect(
      clampMenuPosition({ x: -20, y: 2 }, { width: 220, height: 300 }, { width: 200, height: 250 }),
    ).toEqual({ x: MENU_EDGE_MARGIN, y: MENU_EDGE_MARGIN });
  });
});

describe("menu navigation helpers", () => {
  it("finds first and last enabled indices", () => {
    expect(firstEnabledIndex(ITEMS)).toBe(0);
    expect(lastEnabledIndex(ITEMS)).toBe(4);
    expect(firstEnabledIndex([{ id: "a", label: "A", enabled: false }])).toBe(-1);
    expect(lastEnabledIndex([{ id: "a", label: "A", enabled: false }])).toBe(-1);
  });

  it("moves ArrowDown and ArrowUp skipping disabled items and wrapping", () => {
    expect(nextEnabledIndex(ITEMS, 0, 1)).toBe(2);
    expect(nextEnabledIndex(ITEMS, 4, 1)).toBe(0);
    expect(nextEnabledIndex(ITEMS, 2, -1)).toBe(0);
    expect(nextEnabledIndex(ITEMS, 0, -1)).toBe(4);
    expect(nextEnabledIndex(ITEMS, -1, 1)).toBe(0);
    expect(nextEnabledIndex(ITEMS, -1, -1)).toBe(4);
  });

  it("supports type-ahead by first letter cycling through enabled matches", () => {
    expect(typeAheadIndex(ITEMS, 0, "c")).toBe(2);
    expect(typeAheadIndex(ITEMS, 2, "C")).toBe(3);
    expect(typeAheadIndex(ITEMS, 3, "c")).toBe(2);
    expect(typeAheadIndex(ITEMS, 0, "d")).toBe(4);
    expect(typeAheadIndex(ITEMS, 0, "z")).toBe(-1);
  });

  it("dispatches Arrow/Home/End/type-ahead via menuKeyNextIndex", () => {
    expect(menuKeyNextIndex(ITEMS, 0, "ArrowDown", false)).toBe(2);
    expect(menuKeyNextIndex(ITEMS, 2, "ArrowUp", false)).toBe(0);
    expect(menuKeyNextIndex(ITEMS, 3, "Home", false)).toBe(0);
    expect(menuKeyNextIndex(ITEMS, 0, "End", false)).toBe(4);
    expect(menuKeyNextIndex(ITEMS, 0, "d", false)).toBe(4);
    expect(menuKeyNextIndex(ITEMS, 0, "d", true)).toBeNull();
    expect(menuKeyNextIndex(ITEMS, 0, "Enter", false)).toBeNull();
  });
});

describe("single-menu coordinator", () => {
  it("closes the previous active menu when a new menu claims ownership", () => {
    closeActiveMenu();
    const closeA = vi.fn();
    const closeB = vi.fn();
    const releaseA = claimActiveMenu(closeA);
    expect(closeA).not.toHaveBeenCalled();

    const releaseB = claimActiveMenu(closeB);
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(closeB).not.toHaveBeenCalled();

    releaseA(); // stale release must not affect B
    closeActiveMenu();
    expect(closeB).toHaveBeenCalledTimes(1);
    releaseB();
  });
});
