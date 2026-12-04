import { describe, expect, it, vi } from "vitest";
import type { DarpanPlugin, PauseTransformInput } from "../../shared/plugin/types";
import { PLUGIN_API_VERSION } from "../../shared/plugin/types";
import { createPluginHost } from "./host";

const sampleInput: PauseTransformInput = {
  id: "root:req-1",
  stage: "request",
  url: "https://example.com/api",
  method: "GET",
  resourceType: "XHR",
  headers: [{ name: "Accept", value: "application/json" }],
};

describe("createPluginHost", () => {
  it("is a fast-path no-op when registry is empty", async () => {
    const host = createPluginHost([]);
    expect(host.hasPlugins).toBe(false);
    expect(host.errors()).toEqual([]);
    const res = await host.transformPause(sampleInput);
    expect(res).toBeNull();
  });

  it("applies valid transforms and chains multiple plugins", async () => {
    const p1: DarpanPlugin = {
      id: "p1",
      apiVersion: PLUGIN_API_VERSION,
      name: "Add Header",
      onPauseTransform: (input) => ({
        headers: [...input.headers, { name: "X-Plugin-1", value: "yes" }],
      }),
    };
    const p2: DarpanPlugin = {
      id: "p2",
      apiVersion: PLUGIN_API_VERSION,
      name: "Set Body",
      onPauseTransform: (input) => ({
        method: "POST",
        headers: [...input.headers, { name: "X-Plugin-2", value: "two" }],
        bodyBase64: btoa("hello"),
      }),
    };
    const host = createPluginHost([p1, p2]);
    expect(host.hasPlugins).toBe(true);
    const res = await host.transformPause(sampleInput);
    expect(res).toEqual({
      method: "POST",
      headers: [
        { name: "Accept", value: "application/json" },
        { name: "X-Plugin-1", value: "yes" },
        { name: "X-Plugin-2", value: "two" },
      ],
      bodyBase64: btoa("hello"),
    });
    expect(host.errors()).toEqual([]);
  });

  it("falls back to original and records error when a plugin throws or returns invalid result", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const throwing: DarpanPlugin = {
      id: "bad-throw",
      apiVersion: PLUGIN_API_VERSION,
      name: "Throwing",
      onPauseTransform: () => {
        throw new Error("boom");
      },
    };
    const invalid: DarpanPlugin = {
      id: "bad-shape",
      apiVersion: PLUGIN_API_VERSION,
      name: "Invalid",
      onPauseTransform: () => ({ headers: [{ name: "Bad Name", value: "x" }] }),
    };
    const listener = vi.fn();
    let now = 1000;
    const host = createPluginHost([throwing, invalid], { now: () => now++ });
    host.onErrors(listener);

    const res = await host.transformPause(sampleInput);
    expect(res).toBeNull();
    const errs = host.errors() as Array<{ pluginId: string; message: string; at: number }>;
    expect(errs).toEqual([
      { pluginId: "bad-throw", message: "boom", at: 1000 },
      {
        pluginId: "bad-shape",
        message: "invalid result: headers[0].name is not a valid header name",
        at: 1001,
      },
    ]);
    errs.pop();
    expect(host.errors()).toHaveLength(2);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(warnSpy).not.toHaveBeenCalled();

    host.dismissErrors();
    expect(host.errors()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(3);
    warnSpy.mockRestore();
  });

  it("aborts and falls back on a never-resolving plugin within timeoutMs", async () => {
    let aborted = false;
    const hanging: DarpanPlugin = {
      id: "hang",
      apiVersion: PLUGIN_API_VERSION,
      name: "Hanging",
      onPauseTransform: (_input, ctx) =>
        new Promise(() => {
          ctx.signal.addEventListener("abort", () => {
            aborted = true;
          });
        }),
    };
    const host = createPluginHost([hanging], { timeoutMs: 25, now: () => 5000 });
    const start = Date.now();
    const res = await host.transformPause(sampleInput);
    const elapsed = Date.now() - start;

    expect(res).toBeNull();
    expect(aborted).toBe(true);
    expect(elapsed).toBeLessThan(200);
    expect(host.errors()).toEqual([
      { pluginId: "hang", message: "timed out after 25ms", at: 5000 },
    ]);
  });

  describe("never rejects and bounds time", () => {
    const hostile = (id: string, hook: DarpanPlugin["onPauseTransform"]): DarpanPlugin => ({
      id,
      apiVersion: PLUGIN_API_VERSION,
      name: id,
      ...(hook && { onPauseTransform: hook }),
    });

    it("treats a result with a throwing getter, a throwing Proxy and a rejection as no edit", async () => {
      const getter = hostile("getter", () =>
        Object.defineProperty({}, "method", {
          enumerable: true,
          get() {
            throw new Error("getter");
          },
        }),
      );
      const proxy = hostile(
        "proxy",
        () =>
          new Proxy(
            {},
            {
              ownKeys() {
                throw new Error("proxy");
              },
              getPrototypeOf() {
                throw new Error("proxy");
              },
            },
          ),
      );
      const rejecting = hostile("reject", () => Promise.reject(new Error("rejected")));
      const host = createPluginHost([getter, proxy, rejecting]);
      await expect(host.transformPause(sampleInput)).resolves.toBeNull();
      expect(host.errors().map((e) => e.pluginId)).toEqual(["getter", "proxy", "reject"]);
    });

    it("stops after the total deadline and keeps what it has", async () => {
      const slow = (id: string) =>
        hostile(id, () => new Promise((r) => setTimeout(() => r({ method: "PUT" }), 40)));
      const host = createPluginHost([slow("a"), slow("b"), slow("c")], {
        timeoutMs: 100,
        totalTimeoutMs: 60,
      });
      const res = await host.transformPause(sampleInput);
      expect(res).toEqual({ method: "PUT" });
      expect(host.errors().map((e) => e.pluginId)).toContain("b");
    });

    it("disables a plugin after consecutive failures and resets the count on success", async () => {
      let calls = 0;
      let fail = true;
      const flaky = hostile("flaky", () => {
        calls++;
        if (fail) throw new Error("boom");
        return null;
      });
      const host = createPluginHost([flaky], { maxFailures: 2 });
      await host.transformPause(sampleInput);
      fail = false;
      await host.transformPause(sampleInput);
      fail = true;
      await host.transformPause(sampleInput);
      await host.transformPause(sampleInput);
      expect(host.errors().at(-1)?.message).toMatch(/disabled for this session/);
      const before = calls;
      await host.transformPause(sampleInput);
      expect(calls).toBe(before);
    });

    it("aborts in-flight hooks on demand without counting a failure", async () => {
      let signalAborted = false;
      const hanging = hostile("hang", (_i, ctx) => {
        ctx.signal.addEventListener("abort", () => (signalAborted = true));
        return new Promise(() => undefined);
      });
      const next = vi.fn(() => ({ method: "PUT" }));
      const host = createPluginHost([hanging, hostile("next", next)], { timeoutMs: 5000 });
      const pending = host.transformPause(sampleInput);
      await new Promise((r) => setTimeout(r, 0));
      host.abortInFlight((id) => id === "other");
      host.abortInFlight((id) => id === sampleInput.id);
      await expect(pending).resolves.toBeNull();
      expect(signalAborted).toBe(true);
      expect(next).not.toHaveBeenCalled();
      expect(host.errors()).toEqual([]);
    });

    it("rejects a plugin whose apiVersion does not match", async () => {
      const hook = vi.fn(() => ({ method: "PUT" }));
      const old = {
        id: "old",
        name: "old",
        apiVersion: PLUGIN_API_VERSION + 1,
        onPauseTransform: hook,
      };
      const host = createPluginHost([old]);
      expect(host.hasPlugins).toBe(false);
      await expect(host.transformPause(sampleInput)).resolves.toBeNull();
      expect(hook).not.toHaveBeenCalled();
      expect(host.errors()[0]?.message).toMatch(/API version/);
    });
  });
});
