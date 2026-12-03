/** Rejection for a job dropped because the backlog was full. */
export class LimiterOverflowError extends Error {
  constructor() {
    super("too many pending requests");
    this.name = "LimiterOverflowError";
  }
}

export interface Limiter {
  /** Runs `fn` when a slot is free; higher `priority` starts first, FIFO within a priority. */
  run<T>(fn: () => Promise<T>, priority?: number): Promise<T>;
  readonly inFlight: number;
  readonly queued: number;
}

type Job = { priority: number; start: () => void };

export function createLimiter(opts: { limit: number; maxQueue: number }): Limiter {
  let inFlight = 0;
  // One FIFO per priority, so ordering never needs a sort.
  const lanes = new Map<number, Job[]>();
  let queued = 0;

  function next(): void {
    while (inFlight < opts.limit && queued > 0) {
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
    run<T>(fn: () => Promise<T>, priority = 0): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const start = (): void => {
          inFlight++;
          Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
              inFlight--;
              next();
            });
        };
        if (inFlight < opts.limit) return start();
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
