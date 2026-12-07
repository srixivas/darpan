import { describe, expect, it, vi } from "vitest";
import type { DarpanUiPlugin, UiPluginTab } from "../../extensions/ui";
import { readPluginTabs, stepTab } from "./plugin-tabs";

const tab = (id: string): UiPluginTab => ({ id, label: id, render: () => null });

describe("readPluginTabs", () => {
  it("lists every plugin's tabs with the plugin id", () => {
    const plugins: DarpanUiPlugin[] = [
      { id: "a", name: "A", tabs: [tab("a1"), tab("a2")] },
      { id: "b", name: "B" },
    ];
    expect(readPluginTabs(plugins, vi.fn()).map((t) => [t.pluginId, t.tab.id])).toEqual([
      ["a", "a1"],
      ["a", "a2"],
    ]);
  });

  it("isolates a plugin whose tabs getter throws", () => {
    const onError = vi.fn();
    const broken = {
      id: "bad",
      name: "Bad",
      get tabs(): readonly UiPluginTab[] {
        throw new Error("boom");
      },
    };
    const res = readPluginTabs([broken, { id: "ok", name: "Ok", tabs: [tab("t")] }], onError);
    expect(res.map((t) => t.tab.id)).toEqual(["t"]);
    expect(onError).toHaveBeenCalledWith("bad", expect.any(Error));
  });
});

describe("stepTab", () => {
  const keys = ["History", "Intercept", "plugin:ai"];
  it("moves both ways and wraps through plugin tabs", () => {
    expect(stepTab(keys, "Intercept", 1)).toBe("plugin:ai");
    expect(stepTab(keys, "plugin:ai", 1)).toBe("History");
    expect(stepTab(keys, "History", -1)).toBe("plugin:ai");
  });
  it("starts from the first tab when the current one is unknown", () => {
    expect(stepTab(keys, "gone", 1)).toBe("Intercept");
    expect(stepTab([], "x", 1)).toBeNull();
  });
});
