/**
 * Latency lives in a fixed log-scale histogram (four buckets per doubling, up to about a minute),
 * so a percentile never needs the individual samples and a sample can be taken back out.
 */
export const LATENCY_BUCKETS = 64;
const PER_OCTAVE = 4;

export function latencyBucket(ms: number): number {
  if (!Number.isFinite(ms) || ms < 1) return 0;
  return Math.min(LATENCY_BUCKETS - 1, Math.floor(Math.log2(ms) * PER_OCTAVE) + 1);
}

/** Upper edge of a bucket in ms, which is what a percentile reports. */
export function bucketCeiling(bucket: number): number {
  return bucket === 0 ? 1 : 2 ** (bucket / PER_OCTAVE);
}

/** `p` in 0..1. Null when the histogram is empty. */
export function percentile(hist: readonly number[], p: number): number | null {
  let total = 0;
  for (const n of hist) total += n;
  if (total === 0) return null;
  const rank = Math.max(1, Math.ceil(total * Math.min(1, Math.max(0, p))));
  let seen = 0;
  for (let i = 0; i < hist.length; i++) {
    seen += hist[i] as number;
    if (seen >= rank) return Math.round(bucketCeiling(i));
  }
  return null;
}
