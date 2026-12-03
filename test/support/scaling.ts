import { expect } from "vitest";

const GROWTH_FACTOR = 6;
const FLOOR_MS = 25;
const SAMPLES = 3;

function bestOf(run: (n: number) => void, n: number): number {
  let best = Infinity;
  for (let i = 0; i < SAMPLES; i++) {
    const start = Date.now();
    run(n);
    best = Math.min(best, Date.now() - start);
  }
  return best;
}

/**
 * Asserts that `run` scales about linearly: 4x the input costs at most ~6x the time (quadratic
 * would be ~16x, exponential far more). Comparing against a run on the same machine and taking the
 * best of a few samples keeps it independent of CPU load; the floor stops timer noise on tiny runs
 * from producing a bogus ratio.
 */
export function expectNearLinear(run: (n: number) => void, n: number): void {
  run(n); // warm up the JIT so the small sample isn't inflated by compilation
  const small = Math.max(bestOf(run, n), FLOOR_MS);
  const big = bestOf(run, n * 4);
  expect(big).toBeLessThanOrEqual(small * GROWTH_FACTOR);
}
