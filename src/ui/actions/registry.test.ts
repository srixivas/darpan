import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HeaderActionCtx } from "./context";
import { createActionRegistry } from "./registry";
import { ENABLED, disabledBecause, type ActionDef } from "./types";
import { dismissUiPluginErrors, pluginErrors, setBgPluginErrors } from "../plugins";

const headerCtx: HeaderActionCtx = {
  surface: "header",
  hostSurface: "dashboard",
};

function makeAction(overrides: Partial<ActionDef> & Pick<ActionDef, "id" | "group">): ActionDef {
  return {
    label: overrides.id,
    surfaces: ["header"],
    enabled: () => ENABLED,
    run: () => undefined,
    ...overrides,
  };
}

describe("createActionRegistry", () => {
  beforeEach(() => {
    setBgPluginErrors([]);
    dismissUiPluginErrors();
  });

  it("orders actions by GROUP_ORDER (Send, Copy, Inspect, Edit, Danger), then priority, then registration order", () => {
    const reg = createActionRegistry();
    reg.registerAction(makeAction({ id: "danger-2", group: "Danger", priority: 20 }));
    reg.registerAction(makeAction({ id: "danger-1", group: "Danger", priority: 10 }));
    reg.registerAction(makeAction({ id: "edit-b", group: "Edit", priority: 5 }));
    reg.registerAction(makeAction({ id: "inspect-first", group: "Inspect", priority: 10 }));
    reg.registerAction(makeAction({ id: "inspect-second", group: "Inspect", priority: 10 }));
    reg.registerAction(makeAction({ id: "copy-1", group: "Copy" }));
    reg.registerAction(makeAction({ id: "send-2", group: "Send", priority: 20 }));
    reg.registerAction(makeAction({ id: "send-1", group: "Send", priority: 10 }));
    reg.registerAction(
      makeAction({ id: "other-surface", group: "Send", priority: 1, surfaces: ["repeater"] }),
    );

    const ids = reg.listActions("header", headerCtx).map((a) => a.id);
    expect(ids).toEqual([
      "send-1",
      "send-2",
      "copy-1",
      "inspect-first",
      "inspect-second",
      "edit-b",
      "danger-1",
      "danger-2",
    ]);
  });

  it("rejects duplicate action IDs cleanly without overwriting the existing action", () => {
    const reg = createActionRegistry();
    const first = makeAction({ id: "dup.id", group: "Send", label: "First" });
    reg.registerAction(first);

    expect(() =>
      reg.registerAction(makeAction({ id: "dup.id", group: "Copy", label: "Second" })),
    ).toThrow(/already registered/i);

    expect(reg.getAction("dup.id")?.label).toBe("First");
  });

  it("supports cleanup functions from registerAction and unregisterAction by id", () => {
    const reg = createActionRegistry();
    const dispose = reg.registerAction(makeAction({ id: "temp.one", group: "Inspect" }));
    reg.registerAction(makeAction({ id: "temp.two", group: "Inspect" }));

    expect(reg.getAction("temp.one")).toBeDefined();
    dispose();
    expect(reg.getAction("temp.one")).toBeUndefined();

    // Calling cleanup twice is a safe no-op even if re-registered under the same ID.
    reg.registerAction(makeAction({ id: "temp.one", group: "Edit" }));
    dispose();
    expect(reg.getAction("temp.one")?.group).toBe("Edit");

    expect(reg.unregisterAction("temp.two")).toBe(true);
    expect(reg.unregisterAction("temp.two")).toBe(false);
    expect(reg.getAction("temp.two")).toBeUndefined();
  });

  it("isolates synchronous and asynchronous plugin errors in enabled, label, and run via pluginErrors", async () => {
    const reg = createActionRegistry();
    const goodRun = vi.fn();

    reg.registerAction(
      makeAction({
        id: "plugin.bad-enabled",
        group: "Inspect",
        label: () => {
          throw new Error("label exploded");
        },
        enabled: () => {
          throw new Error("enabled exploded");
        },
        run: () => {
          throw new Error("sync run exploded");
        },
      }),
      { pluginId: "faulty-plugin" },
    );

    reg.registerAction(
      makeAction({
        id: "plugin.bad-async",
        group: "Inspect",
        enabled: () => disabledBecause("custom reason"),
        run: async () => {
          throw new Error("async run exploded");
        },
      }),
      { pluginId: "async-plugin" },
    );

    reg.registerAction(makeAction({ id: "core.good", group: "Send", run: goodRun }), {
      core: true,
    });

    const listed = reg.listActions("header", headerCtx);
    expect(listed.map((a) => a.id)).toEqual([
      "core.good",
      "plugin.bad-enabled",
      "plugin.bad-async",
    ]);

    const bad = listed.find((a) => a.id === "plugin.bad-enabled");
    expect(bad?.status).toEqual({ ok: false, reason: "Plugin error" });
    expect(bad?.resolvedLabel).toBe("plugin.bad-enabled");

    await expect(reg.getAction("plugin.bad-enabled")?.run(headerCtx)).resolves.toBeUndefined();
    await expect(reg.getAction("plugin.bad-async")?.run(headerCtx)).resolves.toBeUndefined();
    await reg.getAction("core.good")?.run(headerCtx);
    expect(goodRun).toHaveBeenCalledOnce();

    const messages = pluginErrors.value.map((e) => `${e.pluginId}:${e.message}`);
    expect(messages).toContain("faulty-plugin:enabled exploded");
    expect(messages).toContain("faulty-plugin:label exploded");
    expect(messages).toContain("faulty-plugin:sync run exploded");
    expect(messages).toContain("async-plugin:async run exploded");
  });
});
