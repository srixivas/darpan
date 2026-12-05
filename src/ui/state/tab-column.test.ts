import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadTabColumn, setTabColumn, showTabColumn } from "./tab-column";

let store: Record<string, unknown> = {};

beforeEach(() => {
  store = {};
  showTabColumn.value = true;
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn(async (k: string) => (k in store ? { [k]: store[k] } : {})),
        set: vi.fn(async (o: Record<string, unknown>) => void Object.assign(store, o)),
      },
    },
  });
});

describe("tab column preference", () => {
  it("is shown by default", async () => {
    await loadTabColumn();
    expect(showTabColumn.value).toBe(true);
  });
  it("persists a hidden choice and restores it", async () => {
    await setTabColumn(false);
    expect(showTabColumn.value).toBe(false);
    showTabColumn.value = true;
    await loadTabColumn();
    expect(showTabColumn.value).toBe(false);
  });
  it("ignores a malformed stored value", async () => {
    store["darpan.history.tabColumn"] = "no";
    await loadTabColumn();
    expect(showTabColumn.value).toBe(true);
  });
  it("keeps working when storage throws", async () => {
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn().mockRejectedValue(new Error("x")),
          set: vi.fn().mockRejectedValue(new Error("x")),
        },
      },
    });
    await loadTabColumn();
    await setTabColumn(false);
    expect(showTabColumn.value).toBe(false);
  });
});
