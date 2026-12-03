import { describe, expect, it, vi } from "vitest";
import { mapLimit, settleWithin, within } from "./bounded";

describe("within", () => {
  it("passes through a result that arrives in time", async () => {
    await expect(within(Promise.resolve(3), 50, "x")).resolves.toBe(3);
  });
  it("rejects a hung operation", async () => {
    await expect(within(new Promise(() => undefined), 10, "send")).rejects.toThrow(
      /send timed out/,
    );
  });
});

describe("settleWithin", () => {
  it("returns after the bound when the work hangs, and swallows rejections", async () => {
    vi.useFakeTimers();
    const done = vi.fn();
    void settleWithin(new Promise(() => undefined), 100).then(done);
    await vi.advanceTimersByTimeAsync(99);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
    await expect(settleWithin(Promise.reject(new Error("x")), 50)).resolves.toBeUndefined();
  });
});

describe("mapLimit", () => {
  it("never exceeds the limit, keeps order and reports failures", async () => {
    let active = 0;
    let peak = 0;
    const items = Array.from({ length: 100 }, (_, i) => i);
    const out = await mapLimit(items, 16, async (i) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      if (i === 7) throw new Error("boom");
      return i * 2;
    });
    expect(peak).toBeLessThanOrEqual(16);
    expect(out[3]).toEqual({ status: "fulfilled", value: 6 });
    expect(out[7]?.status).toBe("rejected");
    expect(out).toHaveLength(100);
  });
  it("handles an empty list", async () => {
    expect(await mapLimit([], 16, async () => 1)).toEqual([]);
  });
});
