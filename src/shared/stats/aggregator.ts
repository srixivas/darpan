import { contribution, type Contribution } from "./contribution";
import { LATENCY_BUCKETS, percentile } from "./latency";
import { Timeline } from "./timeline";
import {
  STATUS_CLASSES,
  type Counted,
  type StatsEntry,
  type StatsSnapshot,
  type TimeBin,
} from "./types";

export type AggregatorOptions = { clock?: () => number };
export type StatsFilter<E extends StatsEntry = StatsEntry> = (entry: E) => boolean;

/** Seconds the "requests per second now" figure averages over. */
const RATE_WINDOW_S = 5;
const SERIES_BINS = 60;
export const DEFAULT_TOP = 8;

function bump(map: Map<string, number>, key: string, by: 1 | -1): void {
  const next = (map.get(key) ?? 0) + by;
  if (next <= 0) map.delete(key);
  else map.set(key, next);
}

function top(map: ReadonlyMap<string, number>, n: number): Counted[] {
  return [...map]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, n);
}

/**
 * Running totals over history rows. Each upsert or eviction costs O(1); nothing walks the whole
 * history on an event. A row's last contribution is remembered so a change (pending to complete)
 * swaps it instead of double counting. The 429 time is a high-water mark: removing the newest
 * 429 leaves it, because finding the next one would need a rescan.
 */
export function createAggregator<E extends StatsEntry = StatsEntry>(
  options: AggregatorOptions = {},
) {
  const clock = options.clock ?? Date.now;
  const rows = new Map<number, Contribution>();
  const timeline = new Timeline();
  const byClass = new Array<number>(STATUS_CLASSES.length).fill(0);
  const hosts = new Map<string, number>();
  const methods = new Map<string, number>();
  const codes = new Map<string, number>();
  const mimes = new Map<string, number>();
  const latency = new Array<number>(LATENCY_BUCKETS).fill(0);
  let count429 = 0;
  let last429At: number | null = null;
  let filter: StatsFilter<E> | null = null;

  const change = (c: Contribution, by: 1 | -1): void => {
    timeline.add(c.sec, c.cls, by);
    byClass[c.cls] = (byClass[c.cls] as number) + by;
    bump(hosts, c.host, by);
    bump(methods, c.method, by);
    if (c.code !== "") bump(codes, c.code, by);
    bump(mimes, c.mime, by);
    if (c.lat >= 0) latency[c.lat] = (latency[c.lat] as number) + by;
    if (c.at429 !== null) {
      count429 += by;
      if (by > 0) last429At = Math.max(last429At ?? 0, c.at429);
    }
  };

  const drop = (id: number): void => {
    const old = rows.get(id);
    if (old === undefined) return;
    rows.delete(id);
    change(old, -1);
  };

  const upsert = (e: E, now: number): void => {
    drop(e.id);
    if (filter !== null && !filter(e)) return;
    const c = contribution(e, timeline.secondOf(e.startedAt, now));
    rows.set(e.id, c);
    change(c, 1);
  };

  const reset = (): void => {
    rows.clear();
    for (const m of [hosts, methods, codes, mimes]) m.clear();
    byClass.fill(0);
    latency.fill(0);
    count429 = 0;
    last429At = null;
  };

  return {
    apply(entries: readonly E[]): void {
      const now = clock();
      for (const e of entries) upsert(e, now);
    },
    remove(ids: readonly number[]): void {
      for (const id of ids) drop(id);
    },
    reset,
    /** Replaces the data with `all` (the one full pass, on opening or a filter change). */
    rebuild(all: Iterable<E>, next: StatsFilter<E> | null): void {
      reset();
      timeline.clear();
      filter = next;
      const now = clock();
      for (const e of all) upsert(e, now);
    },
    series(minutes: number): TimeBin[] {
      return timeline.series(clock(), minutes, SERIES_BINS);
    },
    snapshot(n = DEFAULT_TOP): StatsSnapshot {
      const now = clock();
      return {
        total: rows.size,
        rate: timeline.sum(now, RATE_WINDOW_S) / RATE_WINDOW_S,
        errors: (byClass[2] as number) + (byClass[3] as number) + (byClass[4] as number),
        status5xx: byClass[3] as number,
        count429,
        last429At: count429 > 0 ? last429At : null,
        p50: percentile(latency, 0.5),
        p95: percentile(latency, 0.95),
        byClass: byClass.slice(),
        hosts: top(hosts, n),
        methods: top(methods, n),
        codes: top(codes, n),
        mimes: top(mimes, n),
      };
    },
  };
}

export type Aggregator<E extends StatsEntry = StatsEntry> = ReturnType<typeof createAggregator<E>>;
