import { describe, expect, it, vi } from "vitest";
import type { IconAction } from "../../shared/dto";
import { applyIconAction, createIconAction, POPUP_PATH, type IconApi } from "./icon-action";

function fakeApi(panel = true) {
  const calls: string[] = [];
  const api: IconApi = {
    setPopup: vi.fn((p: string) => (calls.push(`popup:${p}`), Promise.resolve())),
    ...(panel
      ? {
          setOpenPanelOnActionClick: vi.fn(
            (on: boolean) => (calls.push(`panel:${on}`), Promise.resolve()),
          ),
        }
      : {}),
  };
  return { api, calls };
}

describe("applyIconAction", () => {
  it.each([
    ["popup", [`popup:${POPUP_PATH}`, "panel:false"]],
    ["sidepanel", ["popup:", "panel:true"]],
    ["dashboard", ["popup:", "panel:false"]],
  ] as const)("%s sets the toolbar behaviour", async (mode, expected) => {
    const { api, calls } = fakeApi();
    await applyIconAction(mode, api);
    expect(calls).toEqual(expected);
  });

  it("skips the side panel call when the API is missing", async () => {
    const { api, calls } = fakeApi(false);
    await applyIconAction("sidepanel", api);
    expect(calls).toEqual(["popup:"]);
  });
});

function setup(stored: unknown) {
  const { api, calls } = fakeApi();
  const store = {
    load: vi.fn(() => Promise.resolve(stored)),
    save: vi.fn((m: IconAction) => (void m, Promise.resolve())),
  };
  const log = vi.fn();
  return { icon: createIconAction({ api, store, log }), api, calls, store, log };
}

describe("createIconAction", () => {
  it("defaults to popup and applies it on start", async () => {
    const h = setup(undefined);
    await h.icon.start();
    expect(h.icon.get()).toEqual({ iconAction: "popup" });
    expect(h.calls).toEqual([`popup:${POPUP_PATH}`, "panel:false"]);
  });

  it("restores a stored mode and ignores a malformed one", async () => {
    const a = setup({ iconAction: "dashboard" });
    await a.icon.start();
    expect(a.icon.get().iconAction).toBe("dashboard");
    const b = setup({ iconAction: "nope" });
    await b.icon.start();
    expect(b.icon.get().iconAction).toBe("popup");
  });

  it("set applies and persists", async () => {
    const h = setup(undefined);
    await h.icon.start();
    await h.icon.set("sidepanel");
    expect(h.store.save).toHaveBeenCalledWith("sidepanel");
    expect(h.calls.slice(-2)).toEqual(["popup:", "panel:true"]);
    expect(h.icon.get().iconAction).toBe("sidepanel");
  });

  it("a failing load falls back to popup and logs", async () => {
    const h = setup(undefined);
    h.store.load.mockRejectedValueOnce(new Error("boom"));
    await h.icon.start();
    expect(h.icon.get().iconAction).toBe("popup");
    expect(h.log).toHaveBeenCalled();
  });

  it("current() waits for the stored mode", async () => {
    const h = setup({ iconAction: "dashboard" });
    const p = h.icon.current();
    await h.icon.start();
    await expect(p).resolves.toBe("dashboard");
  });
});
