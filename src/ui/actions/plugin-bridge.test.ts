import { beforeEach, describe, expect, it, vi } from "vitest";
import { UI_PLUGIN_API_VERSION, type DarpanUiPlugin } from "../../extensions/ui";
import { dismissUiPluginErrors, pluginErrors, setBgPluginErrors } from "../plugins";
import type { HistoryDetailActionCtx } from "./context";
import { registerUiPlugins } from "./plugin-bridge";
import { createActionRegistry } from "./registry";
import { ENABLED } from "./types";

const detailCtx: HistoryDetailActionCtx = {
  surface: "history-detail",
  entry: {
    id: 1,
    requestId: "r1",
    contextType: "page",
    resourceType: "XHR",
    startedAt: 0,
    state: "complete",
    flags: { preflight: false, fromCache: false, redirected: false, requestBodyIncomplete: false },
    request: { method: "GET", url: "https://example.com/", httpVersion: "HTTP/1.1", headers: [] },
  },
  entries: [],
  fetchEntry: async () => null,
  selectHistoryEntry: () => undefined,
  openTab: () => undefined,
};

describe("UI plugin action bridge", () => {
  beforeEach(() => {
    setBgPluginErrors([]);
    dismissUiPluginErrors();
  });

  it("keeps UI_PLUGIN_API_VERSION = 1 and legacy tabs/renderHistoryDetailActions backwards-compatible", () => {
    expect(UI_PLUGIN_API_VERSION).toBe(1);
    const legacyPlugin: DarpanUiPlugin = {
      id: "legacy",
      name: "Legacy Plugin",
      tabs: [{ id: "t1", label: "Tab 1", render: () => null }],
      renderHistoryDetailActions: () => null,
    };
    const reg = createActionRegistry();
    const cleanup = registerUiPlugins(reg, [legacyPlugin]);
    expect(reg.listActions("history-detail")).toEqual([]);
    cleanup();
  });

  it("registers plugin actions with default Inspect group and default enabled state", async () => {
    const runStatic = vi.fn();
    const runFactory = vi.fn();
    const plugins: readonly DarpanUiPlugin[] = [
      {
        id: "ext-a",
        name: "Ext A",
        actions: [
          {
            id: "ext-a.inspect",
            label: "Inspect item",
            surfaces: ["history-detail"],
            run: runStatic,
          },
        ],
      },
      {
        id: "ext-b",
        name: "Ext B",
        actions: () => [
          {
            id: "ext-b.copy",
            label: "Copy custom",
            group: "Copy",
            surfaces: ["history-detail"],
            run: runFactory,
          },
        ],
      },
    ];

    const reg = createActionRegistry();
    const cleanup = registerUiPlugins(reg, plugins);

    const listed = reg.listActions("history-detail", detailCtx);
    expect(listed.map((a) => [a.id, a.group, a.status.ok])).toEqual([
      ["ext-b.copy", "Copy", true],
      ["ext-a.inspect", "Inspect", true],
    ]);

    await reg.getAction("ext-a.inspect")?.run(detailCtx);
    await reg.getAction("ext-b.copy")?.run(detailCtx);
    expect(runStatic).toHaveBeenCalledWith(detailCtx);
    expect(runFactory).toHaveBeenCalledWith(detailCtx);

    cleanup();
    expect(reg.listActions("history-detail")).toEqual([]);
  });

  it("prevents plugins from overwriting core action IDs and isolates throwing action factories", () => {
    const reg = createActionRegistry();
    reg.registerAction(
      {
        id: "send-to-repeater",
        label: "Send to Repeater",
        group: "Send",
        surfaces: ["history-detail"],
        enabled: () => ENABLED,
        run: () => undefined,
      },
      { core: true },
    );

    const plugins: readonly DarpanUiPlugin[] = [
      {
        id: "hijack-plugin",
        name: "Hijack",
        actions: [
          {
            id: "send-to-repeater",
            label: "Replaced",
            group: "Danger",
            surfaces: ["history-detail"],
            run: () => undefined,
          },
        ],
      },
      {
        id: "broken-factory",
        name: "Broken Factory",
        actions: () => {
          throw new Error("factory crashed");
        },
      },
    ];

    registerUiPlugins(reg, plugins);

    expect(reg.getAction("send-to-repeater")?.label).toBe("Send to Repeater");
    expect(reg.getAction("send-to-repeater")?.core).toBe(true);
    expect(pluginErrors.value.map((e) => `${e.pluginId}:${e.message}`)).toEqual([
      'hijack-plugin:Action "send-to-repeater" is already registered',
      "broken-factory:factory crashed",
    ]);
  });
});
