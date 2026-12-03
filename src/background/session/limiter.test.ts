import { describe, expect, it } from "vitest";
import { createLimiter, LimiterOverflowError } from "./limiter";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe("limiter", () => {
  it("never runs more than the limit at once", async () => {
    const limiter = createLimiter({ limit: 3, maxQueue: 100 });
    let running = 0;
    let peak = 0;
    const gates = Array.from({ length: 20 }, deferred);
    const all = gates.map((g) =>
      limiter.run(async () => {
        running++;
        peak = Math.max(peak, running);
        await g.promise;
        running--;
      }),
    );
    for (const g of gates) {
      await Promise.resolve();
      g.resolve();
      await Promise.resolve();
    }
    await Promise.all(all);
    expect(peak).toBe(3);
    expect(limiter.inFlight).toBe(0);
    expect(limiter.queued).toBe(0);
  });

  it("starts higher priority first and keeps FIFO within a priority", async () => {
    const limiter = createLimiter({ limit: 1, maxQueue: 100 });
    const order: string[] = [];
    const gate = deferred();
    const first = limiter.run(() => gate.promise);
    const job = (name: string, priority: number) =>
      limiter.run(async () => void order.push(name), priority);
    const rest = [job("low1", 0), job("high1", 5), job("low2", 0), job("high2", 5)];
    gate.resolve();
    await Promise.all([first, ...rest]);
    expect(order).toEqual(["high1", "high2", "low1", "low2"]);
  });

  it("rejects over the queue bound and keeps working afterwards", async () => {
    const limiter = createLimiter({ limit: 1, maxQueue: 2 });
    const gate = deferred();
    const running = limiter.run(() => gate.promise);
    const q1 = limiter.run(async () => 1);
    const q2 = limiter.run(async () => 2);
    await expect(limiter.run(async () => 3)).rejects.toBeInstanceOf(LimiterOverflowError);
    gate.resolve();
    await running;
    await expect(Promise.all([q1, q2])).resolves.toEqual([1, 2]);
    await expect(limiter.run(async () => 4)).resolves.toBe(4);
  });

  it("releases the slot when a job throws", async () => {
    const limiter = createLimiter({ limit: 1, maxQueue: 5 });
    await expect(limiter.run(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(limiter.run(async () => "ok")).resolves.toBe("ok");
    expect(limiter.inFlight).toBe(0);
  });

  it("handles a synchronous throw", async () => {
    const limiter = createLimiter({ limit: 1, maxQueue: 5 });
    await expect(
      limiter.run(() => {
        throw new Error("sync");
      }),
    ).rejects.toThrow("sync");
    expect(limiter.inFlight).toBe(0);
  });

  it("keeps the slot until held work settles, even after the job itself finished", async () => {
    const limiter = createLimiter({ limit: 1, maxQueue: 5 });
    const late = deferred();
    await limiter.run(async (hold) => {
      hold(late.promise);
    });
    expect(limiter.inFlight).toBe(1);
    let started = false;
    const second = limiter.run(async () => void (started = true));
    await Promise.resolve();
    expect(started).toBe(false);
    late.resolve();
    await second;
    expect(started).toBe(true);
    expect(limiter.inFlight).toBe(0);
  });

  it("lowering and raising the limit applies to later starts", async () => {
    const limiter = createLimiter({ limit: 4, maxQueue: 50 });
    limiter.setLimit(1);
    const gates = Array.from({ length: 3 }, deferred);
    const jobs = gates.map((g) => limiter.run(() => g.promise));
    await Promise.resolve();
    expect(limiter.inFlight).toBe(1);
    limiter.setLimit(3);
    await Promise.resolve();
    expect(limiter.inFlight).toBe(3);
    gates.forEach((g) => g.resolve());
    await Promise.all(jobs);
  });
});
