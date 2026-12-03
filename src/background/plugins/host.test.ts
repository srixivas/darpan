import { describe, expect, it, vi } from "vitest";
import type { DarpanPlugin, PauseTransformInput } from "../../shared/plugin/types";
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
      name: "Add Header",
      onPauseTransform: (input) => ({
        headers: [...input.headers, { name: "X-Plugin-1", value: "yes" }],
      }),
    };
    const p2: DarpanPlugin = {
      id: "p2",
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
      name: "Throwing",
      onPauseTransform: () => {
        throw new Error("boom");
      },
    };
    const invalid: DarpanPlugin = {
      id: "bad-shape",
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
});
