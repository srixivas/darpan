/** Compact count for a card: 999, 1.2k, 3.4M. Exact below 1000. */
export function compactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n < 1000) return String(Math.floor(n));
  const units = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ] as const;
  for (const [size, suffix] of units) {
    if (n >= size) {
      const v = n / size;
      return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}${suffix}`;
    }
  }
  return String(n);
}

export function rateText(perSecond: number): string {
  if (!Number.isFinite(perSecond) || perSecond <= 0) return "0";
  return perSecond >= 10
    ? String(Math.round(perSecond))
    : (Math.round(perSecond * 10) / 10).toFixed(1);
}

/** "12s ago" style age; a time in the future (clock skew) reads as "just now". */
export function agoText(at: number, now: number): string {
  const s = Math.floor((now - at) / 1000);
  if (!Number.isFinite(s) || s < 2) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function latencyText(ms: number | null): string {
  if (ms === null) return "n/a";
  return ms >= 1000 ? `${Math.round(ms / 100) / 10} s` : `${ms} ms`;
}
