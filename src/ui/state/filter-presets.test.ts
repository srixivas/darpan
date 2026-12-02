import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPreset, loadPresets, removePreset, userPresets } from "./filter-presets";

let store: Record<string, unknown>;
let getDelay: Promise<void> | null;

beforeEach(() => {
  store = {};
  getDelay = null;
  userPresets.value = [];
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (key: string) => {
          // A read observes storage when it was issued, then resolves later.
          const snapshot = { [key]: store[key] };
          if (getDelay) await getDelay;
          return snapshot;
        },
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
      },
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("filter presets", () => {
  it("a slow load cannot overwrite a preset saved meanwhile", async () => {
    let release = (): void => undefined;
    getDelay = new Promise((r) => (release = r));
    const load = loadPresets();
    const save = addPreset("Posts", "method:POST");
    getDelay = null;
    release();
    await Promise.all([load, save]);
    expect(userPresets.value).toEqual([{ name: "Posts", query: "method:POST" }]);
  });

  it("builds on what storage holds, so another panel's save is kept", async () => {
    await addPreset("A", "a");
    store["filterPresets"] = [...(store["filterPresets"] as object[]), { name: "B", query: "b" }];
    await addPreset("C", "c");
    expect(userPresets.value.map((p) => p.name)).toEqual(["A", "B", "C"]);
    await removePreset("A");
    expect((store["filterPresets"] as { name: string }[]).map((p) => p.name)).toEqual(["B", "C"]);
  });

  it("treats unreadable storage as empty", async () => {
    store["filterPresets"] = "garbage";
    await loadPresets();
    expect(userPresets.value).toEqual([]);
  });
});
