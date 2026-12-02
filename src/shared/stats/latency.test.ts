import { describe, expect, it } from "vitest";
import { LATENCY_BUCKETS, latencyBucket, percentile } from "./latency";

const hist = (samples: number[]): number[] => {
  const h = new Array<number>(LATENCY_BUCKETS).fill(0);
  for (const s of samples) h[latencyBucket(s)] = (h[latencyBucket(s)] as number) + 1;
  return h;
};

describe("latency", () => {
  it("returns null for an empty histogram", () => {
    expect(percentile(hist([]), 0.5)).toBeNull();
  });
  it("puts junk and sub-millisecond samples in bucket 0 and caps huge ones", () => {
    expect(latencyBucket(NaN)).toBe(0);
    expect(latencyBucket(-5)).toBe(0);
    expect(latencyBucket(0.2)).toBe(0);
    expect(latencyBucket(Infinity)).toBe(0);
    expect(latencyBucket(1e12)).toBe(LATENCY_BUCKETS - 1);
  });
  it("is within one bucket (about 19%) of the true percentile", () => {
    const samples = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
    const p50 = percentile(hist(samples), 0.5) as number;
    const p95 = percentile(hist(samples), 0.95) as number;
    expect(p50).toBeGreaterThanOrEqual(500);
    expect(p50).toBeLessThanOrEqual(500 * 1.2);
    expect(p95).toBeGreaterThanOrEqual(950);
    expect(p95).toBeLessThanOrEqual(950 * 1.2);
  });
  it("handles a single sample and out-of-range p", () => {
    expect(percentile(hist([100]), 0)).toBe(percentile(hist([100]), 1));
    expect(percentile(hist([100]), 7)).not.toBeNull();
  });
});
