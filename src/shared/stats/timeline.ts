import { STATUS_CLASSES, type TimeBin } from "./types";

const CLASSES = STATUS_CLASSES.length;
/** One slot per second for an hour, the longest chart range. */
export const SLOTS = 3600;
/** A start time this far ahead of the clock is treated as the clock being behind. */
export const SKEW_MS = 5000;
export const NO_SLOT = -1;

/**
 * Per-second request counts by status class in a fixed ring. A slot remembers which second it
 * holds, so a second that rolls off is reset on reuse and stale data is never read as current.
 */
export class Timeline {
  private readonly stamp = new Float64Array(SLOTS).fill(-1);
  private readonly counts = new Uint32Array(SLOTS * CLASSES);

  clear(): void {
    this.stamp.fill(-1);
    this.counts.fill(0);
  }

  /** Second a start time belongs to, or NO_SLOT when it is older than the ring holds. */
  secondOf(startedAt: number, now: number): number {
    if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return NO_SLOT;
    // A start in the future (skewed clock) lands in the current second instead of a future one.
    const at = startedAt > now + SKEW_MS ? now : Math.min(startedAt, now + SKEW_MS);
    const sec = Math.floor(at / 1000);
    return sec < Math.floor(now / 1000) - SLOTS + 1 ? NO_SLOT : sec;
  }

  add(sec: number, cls: number, by: 1 | -1): void {
    if (sec === NO_SLOT) return;
    const slot = ((sec % SLOTS) + SLOTS) % SLOTS;
    if (this.stamp[slot] !== sec) {
      // Taking something out of a second that was already recycled has nothing left to remove.
      if (by < 0) return;
      this.stamp[slot] = sec;
      this.counts.fill(0, slot * CLASSES, slot * CLASSES + CLASSES);
    }
    const i = slot * CLASSES + cls;
    this.counts[i] = Math.max(0, (this.counts[i] as number) + by);
  }

  /** Requests in the last `seconds` seconds, current one included. */
  sum(now: number, seconds: number): number {
    const end = Math.floor(now / 1000);
    let n = 0;
    for (let s = end - seconds + 1; s <= end; s++) {
      const slot = ((s % SLOTS) + SLOTS) % SLOTS;
      if (this.stamp[slot] !== s) continue;
      for (let c = 0; c < CLASSES; c++) n += this.counts[slot * CLASSES + c] as number;
    }
    return n;
  }

  /** `bins` equal bins ending at the current second, oldest first. `minutes * 60 / bins` seconds each. */
  series(now: number, minutes: number, bins: number): TimeBin[] {
    const span = Math.max(1, Math.min(SLOTS, Math.round(minutes * 60)));
    const per = Math.max(1, Math.floor(span / bins));
    const end = Math.floor(now / 1000);
    const first = end - per * bins + 1;
    const out: TimeBin[] = [];
    for (let b = 0; b < bins; b++) {
      const counts = new Array<number>(CLASSES).fill(0);
      for (let s = first + b * per; s < first + (b + 1) * per; s++) {
        const slot = ((s % SLOTS) + SLOTS) % SLOTS;
        if (this.stamp[slot] !== s) continue;
        for (let c = 0; c < CLASSES; c++) {
          counts[c] = (counts[c] as number) + (this.counts[slot * CLASSES + c] as number);
        }
      }
      out.push({ start: (first + b * per) * 1000, counts });
    }
    return out;
  }
}
