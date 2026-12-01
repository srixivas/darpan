import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_KEY, activeTheme, initTheme, setTheme, themeSetting } from "./theme-state";

type StorageListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

let store: Record<string, unknown>;
let listeners: StorageListener[];
let mediaListeners: (() => void)[];
let systemDark: boolean;
let dataset: Record<string, string>;

beforeEach(() => {
  store = {};
  listeners = [];
  mediaListeners = [];
  systemDark = true;
  dataset = {};
  vi.stubGlobal("document", { documentElement: { dataset } });
  vi.stubGlobal("window", {
    matchMedia: () => ({
      get matches() {
        return systemDark;
      },
      addEventListener: (_: string, fn: () => void) => mediaListeners.push(fn),
      removeEventListener: (_: string, fn: () => void) => {
        mediaListeners = mediaListeners.filter((f) => f !== fn);
      },
    }),
  });
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
      },
      onChanged: {
        addListener: (fn: StorageListener) => listeners.push(fn),
        removeListener: (fn: StorageListener) => {
          listeners = listeners.filter((f) => f !== fn);
        },
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("theme state", () => {
  it("applies the default when nothing or junk is stored", async () => {
    await initTheme();
    expect(dataset["theme"]).toBe("darpan-dark");
    store[THEME_KEY] = "nope";
    await initTheme();
    expect(dataset["theme"]).toBe("darpan-dark");
  });

  it("applies and persists a chosen theme", async () => {
    await initTheme();
    await setTheme("dracula");
    expect(dataset["theme"]).toBe("dracula");
    expect(store[THEME_KEY]).toBe("dracula");
  });

  it("follows storage changes from other surfaces", async () => {
    await initTheme();
    listeners[0]?.({ [THEME_KEY]: { newValue: "monochrome" } }, "local");
    expect(dataset["theme"]).toBe("monochrome");
    listeners[0]?.({ [THEME_KEY]: { newValue: "light" } }, "sync");
    expect(dataset["theme"]).toBe("monochrome");
  });

  it("follows the OS preference only while set to system", async () => {
    store[THEME_KEY] = "system";
    await initTheme();
    expect(themeSetting.value).toBe("system");
    expect(activeTheme.value).toBe("darpan-dark");
    systemDark = false;
    mediaListeners.forEach((f) => f());
    expect(dataset["theme"]).toBe("light");
    await setTheme("dracula");
    systemDark = true;
    mediaListeners.forEach((f) => f());
    expect(dataset["theme"]).toBe("dracula");
  });

  it("stops listening after unsubscribe", async () => {
    const off = await initTheme();
    off();
    expect(listeners).toHaveLength(0);
    expect(mediaListeners).toHaveLength(0);
  });
});
