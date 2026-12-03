import { describe, expect, it, vi } from "vitest";
import { createResponsibleUse, type ResponsibleUseStore } from "./responsible-use";

function memoryStore(initial?: unknown): {
  store: ResponsibleUseStore;
  saved: unknown[];
} {
  let value = initial;
  const saved: unknown[] = [];
  return {
    saved,
    store: {
      load: () => Promise.resolve(value),
      save: (ack) => {
        value = ack;
        saved.push(ack);
        return Promise.resolve();
      },
    },
  };
}

describe("createResponsibleUse", () => {
  it("starts unacked when nothing is stored", async () => {
    const { store } = memoryStore();
    const ctrl = createResponsibleUse({ store, log: vi.fn() });
    expect(ctrl.isAcked()).toBe(false);
    await ctrl.load();
    expect(ctrl.isAcked()).toBe(false);
  });

  it("loads a valid current acknowledgement", async () => {
    const { store } = memoryStore({ ackVersion: 1, ackedAt: 1234 });
    const ctrl = createResponsibleUse({ store, log: vi.fn() });
    await ctrl.load();
    expect(ctrl.isAcked()).toBe(true);
  });

  it("treats outdated or malformed stored data as unacked", async () => {
    const { store } = memoryStore({ ackVersion: 0, ackedAt: 1234 });
    const ctrl = createResponsibleUse({ store, log: vi.fn() });
    await ctrl.load();
    expect(ctrl.isAcked()).toBe(false);
  });

  it("handles storage load errors gracefully", async () => {
    const log = vi.fn();
    const ctrl = createResponsibleUse({
      store: {
        load: () => Promise.reject(new Error("storage failed")),
        save: () => Promise.resolve(),
      },
      log,
    });
    await ctrl.load();
    expect(ctrl.isAcked()).toBe(false);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("persists acceptance and marks acked", async () => {
    const { store, saved } = memoryStore();
    const ctrl = createResponsibleUse({ store, now: () => 5000, log: vi.fn() });
    await ctrl.accept(1);
    expect(ctrl.isAcked()).toBe(true);
    expect(saved).toEqual([{ ackVersion: 1, ackedAt: 5000 }]);
  });

  it("rejects invalid or outdated version in accept", async () => {
    const { store, saved } = memoryStore();
    const ctrl = createResponsibleUse({ store, currentVersion: 2, log: vi.fn() });
    await expect(ctrl.accept(1)).rejects.toThrow("Invalid acknowledgement version.");
    await expect(ctrl.accept(0)).rejects.toThrow("Invalid acknowledgement version.");
    expect(ctrl.isAcked()).toBe(false);
    expect(saved).toEqual([]);
  });
});
