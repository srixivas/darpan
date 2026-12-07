import { describe, expect, it } from "vitest";
import {
  ENABLED,
  disabledBecause,
  type ActionGroup,
  type EvaluatedAction,
  type HeaderActionCtx,
} from "../actions";
import {
  filterAndGroupPaletteItems,
  flattenPaletteGroups,
  initialPaletteIndex,
  movePaletteIndex,
  scorePaletteMatch,
  type PaletteItem,
} from "./command-palette-search";

const ctx: HeaderActionCtx = { surface: "header", hostSurface: "dashboard" };

function makeItem(
  id: string,
  label: string,
  group: ActionGroup,
  opts: { disabledReason?: string; description?: string; shortcutLabel?: string } = {},
): PaletteItem {
  const status = opts.disabledReason ? disabledBecause(opts.disabledReason) : ENABLED;
  const action: EvaluatedAction = {
    id,
    label,
    ...(opts.description !== undefined ? { description: opts.description } : {}),
    group,
    surfaces: ["header"],
    core: true,
    enabled: () => status,
    run: () => undefined,
    status,
    resolvedLabel: label,
  };
  return {
    id,
    surface: "header",
    action,
    ctx,
    ...(opts.shortcutLabel !== undefined ? { shortcutLabel: opts.shortcutLabel } : {}),
  };
}

describe("command-palette-search", () => {
  const items: PaletteItem[] = [
    makeItem("drop", "Drop", "Danger", { shortcutLabel: "⌘D" }),
    makeItem("copy-curl", "Copy as cURL", "Copy", { description: "Shell command" }),
    makeItem("forward-resp", "Forward + intercept response", "Send", { shortcutLabel: "⌘⇧↵" }),
    makeItem("forward", "Forward", "Send", { shortcutLabel: "⌘↵" }),
    makeItem("inspect-body", "Load full body", "Inspect", { disabledReason: "Already loaded" }),
    makeItem("edit-rename", "Rename tab", "Edit"),
  ];

  it("groups items in Send -> Copy -> Inspect -> Edit -> Danger order on empty query", () => {
    const groups = filterAndGroupPaletteItems(items, "");
    expect(groups.map((g) => g.group)).toEqual(["Send", "Copy", "Inspect", "Edit", "Danger"]);
    expect(groups[0]?.items.map((i) => i.id)).toEqual(["forward-resp", "forward"]);
  });

  it("ranks exact label match ahead of prefix/substring matches within a group", () => {
    const groups = filterAndGroupPaletteItems(items, "Forward");
    expect(groups.map((g) => g.group)).toEqual(["Send"]);
    expect(groups[0]?.items.map((i) => i.id)).toEqual(["forward", "forward-resp"]);
  });

  it("matches by description, group, shortcut, and character subsequence", () => {
    const drop = items[0];
    const copyCurl = items[1];
    if (!drop || !copyCurl) throw new Error("missing test items");
    expect(scorePaletteMatch("shell", copyCurl)).toBeGreaterThan(0);
    expect(scorePaletteMatch("danger", drop)).toBeGreaterThan(0);
    expect(scorePaletteMatch("cac", copyCurl)).toBeGreaterThan(0);
    expect(scorePaletteMatch("zzzzzz", copyCurl)).toBeNull();
  });

  it("selects first enabled item initially and wraps keyboard navigation", () => {
    const allDisabled = [makeItem("a", "A", "Send", { disabledReason: "No item" })];
    expect(initialPaletteIndex(allDisabled)).toBe(0);
    expect(initialPaletteIndex([])).toBe(-1);

    const mixed = [
      makeItem("a", "A", "Send", { disabledReason: "No item" }),
      makeItem("b", "B", "Send"),
    ];
    expect(initialPaletteIndex(mixed)).toBe(1);

    const flat = flattenPaletteGroups(filterAndGroupPaletteItems(items, ""));
    expect(movePaletteIndex(flat, 0, -1)).toBe(flat.length - 1);
    expect(movePaletteIndex(flat, flat.length - 1, 1)).toBe(0);
    expect(movePaletteIndex(flat, 2, "home")).toBe(0);
    expect(movePaletteIndex(flat, 2, "end")).toBe(flat.length - 1);
  });
});
