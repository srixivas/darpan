/** A hung iframe or service-worker child must not hold a lock for a whole CDP timeout. */
export const CHILD_SEND_TIMEOUT_MS = 1500;

/** Rejects after `ms` when `work` has not settled; the work itself keeps running unobserved. */
export function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Resolves when `work` settles or after `ms`, whichever is first; never rejects. */
export async function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work.then(undefined, () => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `fn` over `items` with at most `limit` in flight; one settled result per item, in order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const out = new Array<PromiseSettledResult<R>>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      const item = items[i] as T;
      out[i] = await Promise.resolve()
        .then(() => fn(item))
        .then(
          (value): PromiseSettledResult<R> => ({ status: "fulfilled", value }),
          (reason: unknown): PromiseSettledResult<R> => ({ status: "rejected", reason }),
        );
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Like `mapLimit`, with an independent limit per lane: a lane whose calls hang (a stuck child
 * session) holds only its own slots and never delays the others.
 */
export async function mapLanes<T, R>(
  items: readonly T[],
  laneOf: (item: T) => string,
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const lanes = new Map<string, number[]>();
  items.forEach((item, i) => {
    const lane = laneOf(item);
    const list = lanes.get(lane);
    if (list) list.push(i);
    else lanes.set(lane, [i]);
  });
  const out = new Array<PromiseSettledResult<R>>(items.length);
  await Promise.all(
    [...lanes.values()].map(async (indexes) => {
      const settled = await mapLimit(indexes, limit, (i) => fn(items[i] as T));
      settled.forEach((r, k) => (out[indexes[k] as number] = r));
    }),
  );
  return out;
}

/** Sends Fetch.enable/disable to a session; a child that does not answer in time is given up on. */
export function boundedFetchSend<T>(
  isChild: boolean,
  sent: Promise<T>,
  method: string,
): Promise<T> {
  return isChild ? within(sent, CHILD_SEND_TIMEOUT_MS, method) : sent;
}
