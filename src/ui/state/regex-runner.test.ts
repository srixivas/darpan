import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRegexRunner, type RegexRequest, type WorkerLike } from "./regex-runner";

type Fake = WorkerLike & { terminated: boolean; sent: RegexRequest[] };

function fake(reply: boolean, pingToo = true): Fake {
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
      if (reply || (pingToo && m.inputs.length === 0))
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

  it("gives each chunk its own budget and does not count worker start-up", async () => {
    const w = fake(false, false);
    const runner = createRegexRunner(() => w, 200);
    const answer = runner.test("a", Array(1200).fill("x"));
    const reply = async (): Promise<void> => {
      await vi.advanceTimersByTimeAsync(0);
      const m = w.sent[w.sent.length - 1] as RegexRequest;
      // The cold worker takes longer than one chunk budget to answer the warm-up.
      await vi.advanceTimersByTimeAsync(m.inputs.length === 0 ? 1500 : 150);
      w.onmessage?.({ data: { id: m.id, results: m.inputs.map(() => true) } });
      await vi.advanceTimersByTimeAsync(0);
    };
    for (let i = 0; i < 4; i++) await reply();
    expect((await answer) as boolean[]).toHaveLength(1200);
    expect(w.sent.map((m) => m.inputs.length)).toEqual([0, 500, 500, 200]);
    expect(w.terminated).toBe(false);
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
