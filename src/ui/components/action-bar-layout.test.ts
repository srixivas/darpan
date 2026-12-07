import { describe, expect, it } from "vitest";
import { ENABLED, type ActionGroup, type EvaluatedAction } from "../actions";
import {
  canDemote,
  demoteInline,
  groupActions,
  partitionNarrowActions,
  pickActionBarMode,
  rovingNextIndex,
} from "./action-bar-layout";

function fakeAction(
  id: string,
  group: ActionGroup,
  extra: Partial<Pick<EvaluatedAction, "primary" | "danger" | "secondary" | "variant">> = {},
): EvaluatedAction {
  return {
    id,
    label: id,
    resolvedLabel: id,
    group,
    surfaces: ["intercept-item"],
    core: true,
    status: ENABLED,
    enabled: () => ENABLED,
    run: () => undefined,
    ...extra,
  };
}

describe("pickActionBarMode", () => {
  it("selects narrow <= 420, medium <= 640, wide > 640, and defaults to wide before measurement", () => {
    expect(pickActionBarMode(0)).toBe("wide");
    expect(pickActionBarMode(360)).toBe("narrow");
    expect(pickActionBarMode(420)).toBe("narrow");
    expect(pickActionBarMode(421)).toBe("medium");
    expect(pickActionBarMode(640)).toBe("medium");
    expect(pickActionBarMode(641)).toBe("wide");
    expect(pickActionBarMode(1280)).toBe("wide");
  });

  it("honours an explicit forced mode", () => {
    expect(pickActionBarMode(1200, "narrow")).toBe("narrow");
    expect(pickActionBarMode(300, "wide")).toBe("wide");
    expect(pickActionBarMode(300, "medium")).toBe("medium");
  });
});

describe("groupActions", () => {
  it("groups actions in canonical Send -> Copy -> Inspect -> Edit -> Danger order and skips empty groups", () => {
    const actions = [
      fakeAction("drop", "Danger", { danger: true }),
      fakeAction("copy-curl", "Copy"),
      fakeAction("forward", "Send", { primary: true }),
      fakeAction("paste", "Edit"),
      fakeAction("copy-llm", "Copy"),
      fakeAction("inspect-1", "Inspect"),
    ];
    const buckets = groupActions(actions);
    expect(buckets.map((b) => b.group)).toEqual(["Send", "Copy", "Inspect", "Edit", "Danger"]);
    expect(buckets.find((b) => b.group === "Copy")?.actions.map((a) => a.id)).toEqual([
      "copy-curl",
      "copy-llm",
    ]);
  });

  it("omits groups with no actions", () => {
    const buckets = groupActions([
      fakeAction("forward", "Send", { primary: true }),
      fakeAction("drop", "Danger", { danger: true }),
    ]);
    expect(buckets.map((b) => b.group)).toEqual(["Send", "Danger"]);
  });
});

describe("partitionNarrowActions", () => {
  it("keeps primary and danger actions inline and moves others to overflow", () => {
    const actions = [
      fakeAction("forward", "Send", { primary: true }),
      fakeAction("forward-int", "Send"),
      fakeAction("copy-curl", "Copy"),
      fakeAction("copy-llm", "Copy"),
      fakeAction("drop", "Danger", { danger: true }),
    ];
    const { inline, overflow } = partitionNarrowActions(actions);
    expect(inline.map((a) => a.id)).toEqual(["forward", "drop"]);
    expect(overflow.map((a) => a.id)).toEqual(["forward-int", "copy-curl", "copy-llm"]);
  });

  it("honours pinnedIds in addition to primary and danger", () => {
    const actions = [
      fakeAction("forward", "Send", { primary: true }),
      fakeAction("send-rep", "Send"),
      fakeAction("copy-curl", "Copy"),
      fakeAction("drop", "Danger", { danger: true }),
    ];
    const { inline, overflow } = partitionNarrowActions(actions, new Set(["send-rep"]));
    expect(inline.map((a) => a.id)).toEqual(["forward", "send-rep", "drop"]);
    expect(overflow.map((a) => a.id)).toEqual(["copy-curl"]);
  });

  it("moves danger actions to overflow when keepDangerInline is false", () => {
    const actions = [
      fakeAction("forward-all", "Send"),
      fakeAction("forward-selected", "Send"),
      fakeAction("forward-matching", "Send"),
      fakeAction("drop-selected", "Danger", { danger: true }),
      fakeAction("drop-matching", "Danger", { danger: true }),
    ];
    const { inline, overflow } = partitionNarrowActions(actions, new Set(["forward-all"]), false);
    expect(inline.map((a) => a.id)).toEqual(["forward-all"]);
    expect(overflow.map((a) => a.id)).toEqual([
      "forward-selected",
      "forward-matching",
      "drop-selected",
      "drop-matching",
    ]);
  });

  it("keeps the first action inline when no primary, danger, or pinned action exists", () => {
    const actions = [fakeAction("copy-curl", "Copy"), fakeAction("copy-llm", "Copy")];
    const { inline, overflow } = partitionNarrowActions(actions);
    expect(inline.map((a) => a.id)).toEqual(["copy-curl"]);
    expect(overflow.map((a) => a.id)).toEqual(["copy-llm"]);
  });
});

describe("rovingNextIndex", () => {
  it("wraps ArrowRight and ArrowLeft and jumps on Home/End", () => {
    expect(rovingNextIndex(0, 4, "ArrowRight")).toBe(1);
    expect(rovingNextIndex(3, 4, "ArrowRight")).toBe(0);
    expect(rovingNextIndex(0, 4, "ArrowLeft")).toBe(3);
    expect(rovingNextIndex(2, 4, "ArrowLeft")).toBe(1);
    expect(rovingNextIndex(2, 4, "Home")).toBe(0);
    expect(rovingNextIndex(1, 4, "End")).toBe(3);
  });

  it("returns null for non-navigation keys or empty lists", () => {
    expect(rovingNextIndex(0, 4, "Enter")).toBeNull();
    expect(rovingNextIndex(0, 4, "Escape")).toBeNull();
    expect(rovingNextIndex(0, 0, "ArrowRight")).toBeNull();
  });
});

describe("demoteInline", () => {
  const forward = fakeAction("forward", "Send", { primary: true });
  const send = fakeAction("send", "Send");
  const copy = fakeAction("copy", "Copy");
  const drop = fakeAction("drop", "Danger", { danger: true });
  const partition = { inline: [forward, send, copy, drop], overflow: [] };

  it("returns the partition unchanged for zero", () => {
    expect(demoteInline(partition, 0)).toBe(partition);
  });

  it("moves the last secondary inline actions to overflow and keeps primary and danger", () => {
    const one = demoteInline(partition, 1);
    expect(one.inline.map((a) => a.id)).toEqual(["forward", "send", "drop"]);
    expect(one.overflow.map((a) => a.id)).toEqual(["copy"]);
    const two = demoteInline(partition, 2);
    expect(two.inline.map((a) => a.id)).toEqual(["forward", "drop"]);
    expect(two.overflow.map((a) => a.id)).toEqual(["send", "copy"]);
  });

  it("reports whether anything is left to demote", () => {
    expect(canDemote(partition, 1)).toBe(true);
    expect(canDemote(partition, 2)).toBe(false);
  });
});
