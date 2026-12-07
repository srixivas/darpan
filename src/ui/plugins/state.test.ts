import { beforeEach, describe, expect, it } from "vitest";
import {
  dismissUiPluginErrors,
  pluginErrors,
  recordUiPluginError,
  setBgPluginErrors,
} from "./state";

describe("ui plugin error state", () => {
  beforeEach(() => {
    setBgPluginErrors([]);
    dismissUiPluginErrors();
  });

  it("merges background and UI plugin errors without snapshot resets erasing UI errors", () => {
    recordUiPluginError("ui-ext", new Error("action boom"), 100);
    setBgPluginErrors([{ pluginId: "bg-ext", message: "hook failed", at: 200 }]);

    expect(pluginErrors.value).toEqual([
      { pluginId: "bg-ext", message: "hook failed", at: 200 },
      { pluginId: "ui-ext", message: "action boom", at: 100 },
    ]);

    setBgPluginErrors([]);
    expect(pluginErrors.value).toEqual([{ pluginId: "ui-ext", message: "action boom", at: 100 }]);
  });

  it("formats non-Error values, truncates oversized messages, and caps retained UI errors", () => {
    recordUiPluginError("ui-ext", "plain string", 10);
    expect(pluginErrors.value.at(-1)?.message).toBe("plain string");

    recordUiPluginError("ui-ext", "x".repeat(600), 20);
    expect(pluginErrors.value.at(-1)?.message).toHaveLength(503);
    expect(pluginErrors.value.at(-1)?.message.endsWith("...")).toBe(true);

    dismissUiPluginErrors();
    for (let i = 0; i < 25; i++) {
      recordUiPluginError("ui-ext", `err-${i}`, i);
    }
    expect(pluginErrors.value).toHaveLength(20);
    expect(pluginErrors.value[0]?.message).toBe("err-5");
    expect(pluginErrors.value[19]?.message).toBe("err-24");
  });
});
