import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPreset, loadPresets, presetError, removePreset, userPresets } from "./filter-presets";

let store: Record<string, unknown>;
let getDelay: Promise<void> | null;
let latency: number;

beforeEach(() => {
  store = {};
  getDelay = null;
  latency = 0;
  userPresets.value = [];
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (key: string) => {
          // A read observes storage when it was issued, then resolves later.
          const snapshot = { [key]: store[key] };
          if (getDelay) await getDelay;
          if (latency) await new Promise((r) => setTimeout(r, latency));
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

  it("two windows saving at once keep both presets", async () => {
    // A shared mutex stands in for Web Locks; storage reads are slow so unlocked writes would race.
    let tail: Promise<unknown> = Promise.resolve();
    vi.stubGlobal("navigator", {
      locks: {
        request: <T>(_: string, op: () => Promise<T>): Promise<T> => {
          const run = tail.then(op);
          tail = run.catch(() => undefined);
          return run;
        },
      },
    });
    latency = 5;
    vi.resetModules();
    const other = await import("./filter-presets");
    await Promise.all([addPreset("A", "a"), other.addPreset("B", "b")]);
    expect((store["filterPresets"] as { name: string }[]).map((p) => p.name).sort()).toEqual([
      "A",
      "B",
    ]);
  });

  it("a failed write is reported and the list keeps what was saved", async () => {
    await addPreset("A", "a");
    chrome.storage.local.set = async () => {
      throw new Error("quota");
    };
    expect(await addPreset("B", "b")).toBe(false);
    expect(presetError.value).toMatch(/Could not save/);
    expect(userPresets.value.map((p) => p.name)).toEqual(["A"]);
  });

  it("treats unreadable storage as empty", async () => {
    store["filterPresets"] = "garbage";
    await loadPresets();
    expect(userPresets.value).toEqual([]);
  });
});
