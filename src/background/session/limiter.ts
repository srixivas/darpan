/** Rejection for a job dropped because the backlog was full. */
export class LimiterOverflowError extends Error {
  constructor() {
    super("too many pending requests");
    this.name = "LimiterOverflowError";
  }
}

export interface Limiter {
  /**
   * Runs `fn` when a slot is free; higher `priority` starts first, FIFO within a priority.
   * The slot is held until `fn`'s promise and every promise passed to `hold` have settled, so a
   * caller can stop waiting (a timeout) while the work it started still counts as in flight.
   */
  run<T>(fn: (hold: (p: Promise<unknown>) => void) => Promise<T>, priority?: number): Promise<T>;
  /** Changes the cap; queued jobs start if it grew. In-flight jobs are never cancelled. */
  setLimit(limit: number): void;
  readonly inFlight: number;
  readonly queued: number;
}

type Job = { priority: number; start: () => void };

export function createLimiter(opts: {
  limit: number;
  maxQueue: number;
  onIdle?: () => void;
}): Limiter {
  let limit = opts.limit;
  let inFlight = 0;
  // One FIFO per priority, so ordering never needs a sort.
  const lanes = new Map<number, Job[]>();
  let queued = 0;

  function next(): void {
    while (inFlight < limit && queued > 0) {
      let best: number | undefined;
      for (const [p, lane] of lanes)
        if (lane.length > 0 && (best === undefined || p > best)) best = p;
      if (best === undefined) return;
      const lane = lanes.get(best) as Job[];
      const job = lane.shift() as Job;
      if (lane.length === 0) lanes.delete(best);
      queued--;
      job.start();
    }
  }

  return {
    setLimit(n: number): void {
      limit = n;
      next();
    },
    run<T>(fn: (hold: (p: Promise<unknown>) => void) => Promise<T>, priority = 0): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const start = (): void => {
          inFlight++;
          const held: Promise<unknown>[] = [];
          const release = (): void => {
            inFlight--;
            next();
            if (inFlight === 0 && queued === 0) opts.onIdle?.();
          };
          // The caller hears back first; the slot frees once nothing it started is outstanding.
          const settle = (finish: () => void): void => {
            if (held.length === 0) release();
            finish();
            if (held.length > 0) void Promise.all(held).then(release);
          };
          Promise.resolve()
            .then(() => fn((p) => void held.push(p.catch(() => undefined))))
            .then(
              (r) => settle(() => resolve(r)),
              (err: unknown) => settle(() => reject(err)),
            );
        };
        if (inFlight < limit) return start();
        if (queued >= opts.maxQueue) return reject(new LimiterOverflowError());
        const lane = lanes.get(priority) ?? [];
        lane.push({ priority, start });
        lanes.set(priority, lane);
        queued++;
      });
    },
    get inFlight() {
      return inFlight;
    },
    get queued() {
      return queued;
    },
  };
}
