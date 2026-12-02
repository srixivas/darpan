import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRegexRunner, type RegexRequest, type WorkerLike } from "./regex-runner";

type Fake = WorkerLike & { terminated: boolean; sent: RegexRequest[] };

function fake(reply: boolean): Fake {
  const w: Fake = {
    terminated: false,
    sent: [],
    onmessage: null,
    onerror: null,
    terminate() {
      w.terminated = true;
    },
    postMessage(m) {
      w.sent.push(m);
      if (reply)
        queueMicrotask(() =>
          w.onmessage?.({ data: { id: m.id, results: m.inputs.map(() => true) } }),
        );
    },
  };
  return w;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("regex runner", () => {
  it("returns the worker's answers and reuses one worker", async () => {
    const made: Fake[] = [];
    const runner = createRegexRunner(() => made[made.push(fake(true)) - 1] as Fake, 200);
    expect(await runner.test("a", ["x", "y"])).toEqual([true, true]);
    expect(await runner.test("b", ["z"])).toEqual([true]);
    expect(made).toHaveLength(1);
  });

  it("terminates a worker that misses the budget and starts a fresh one next time", async () => {
    const made: Fake[] = [];
    const runner = createRegexRunner(() => made[made.push(fake(made.length > 0)) - 1] as Fake, 200);
    const slow = runner.test("(a?){30}a{30}", ["a".repeat(30)]);
    await vi.advanceTimersByTimeAsync(200);
    expect(await slow).toBe("timeout");
    expect(made[0]?.terminated).toBe(true);
    expect(await runner.test("b", ["z"])).toEqual([true]);
    expect(made).toHaveLength(2);
  });
});
